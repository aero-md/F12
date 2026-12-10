namespace F12.Projects.Monopepsi;

public enum Phase { Roll, Buy, Buyout, Choice, Debt, End, Over }

/// <summary>Coup refusé. <see cref="Exception.Message"/> est un code stable, traduit par le front.</summary>
public sealed class RuleException(string code) : Exception(code);

public sealed class Player(int id, string name)
{
    public int Id { get; } = id;
    public string Name { get; } = name;
    public int Cash { get; set; } = Game.Capital;
    public int Pos { get; set; }
    public bool Jailed { get; set; }
    public int JailTries { get; set; }
    /// <summary>Cartes de sortie gardées en main (identifiants).</summary>
    public List<string> JailCards { get; } = [];
    public bool Out { get; set; }
}

/// <summary>Titre de propriété. Niveau : 0 nu, 1 à 3 diplômes, 4 titre.</summary>
public sealed class Deed(int owner)
{
    public int Owner { get; set; } = owner;
    public int Level { get; set; }
}

public sealed record Debt(int Amount, int? Creditor);

/// <summary>
/// Entrée du journal. Le front en tire son texte, et rejoue un coup étape par étape : <paramref name="Pos"/>
/// est la case du joueur à cet instant, <paramref name="Dice"/> son lancer.
/// </summary>
public sealed record LogEntry(int N, string Type, int Player, int Pos, string? Ref = null, int Amount = 0, int? Other = null, int[]? Dice = null);

/// <summary>
/// Une partie. Pas de verrou ici : <see cref="Room"/> sérialise les appels.
/// Un seul joueur agit à la fois ; <see cref="Phase"/> dit ce qu'il peut faire.
/// </summary>
public sealed class Game
{
    public const int Capital = 120_000, Salary = 20_000, Bail = 5_000;
    public const int StationRent = 4_000, UtilityRent = 500, UtilityPairRent = 1_500;
    /// <summary>Groupes complets à réunir pour gagner, où qu'ils soient.</summary>
    public const int GroupsToWin = 3;
    const int MaxJailTries = 3, LogSize = 60;

    readonly Func<int> _die;
    readonly Dictionary<string, Deed> _deeds = [];
    readonly Queue<string> _ch, _co;
    readonly List<LogEntry> _log = [];
    int _turn, _doubles, _logCount;
    bool _again;

    public IReadOnlyList<Player> Players { get; }
    public IReadOnlyDictionary<string, Deed> Deeds => _deeds;
    public IReadOnlyList<LogEntry> Log => _log;
    public Phase Phase { get; private set; } = Phase.Roll;
    public Player Current => Players[_turn];
    public (int A, int B)? Dice { get; private set; }
    public Debt? Debt { get; private set; }
    /// <summary>Ce qui a fait gagner : « groups », « side », « stations », ou « last » (dernier en jeu).</summary>
    public string? WonBy { get; private set; }
    /// <summary>Dernière carte piochée pendant ce tour.</summary>
    public string? Card { get; private set; }

    /// <param name="die">Un dé, de 1 à 6.</param>
    /// <param name="shuffle">Mélange des paquets ; null : ordre du plateau (tests).</param>
    public Game(IEnumerable<string> names, Func<int> die, Action<string[]>? shuffle = null)
    {
        _die = die;
        Players = [.. names.Select((n, i) => new Player(i, n))];
        _ch = Deck("CH");
        _co = Deck("CO");

        Queue<string> Deck(string prefix)
        {
            string[] ids = [.. Board.Cards.Keys.Where(k => k.StartsWith(prefix, StringComparison.Ordinal)).Order(StringComparer.Ordinal)];
            shuffle?.Invoke(ids);
            return new Queue<string>(ids);
        }
    }

    Cell Here => Board.Cells[Current.Pos];

    // ── Coups ────────────────────────────────────────────────────────────────

    public void Act(int player, string action, string? arg)
    {
        Require(Phase != Phase.Over, "over");
        Require(player == Current.Id, "not-your-turn");
        switch (action)
        {
            case "roll": Roll(); break;
            case "bail": PayBail(); break;
            case "jailcard": UseJailCard(); break;
            case "buy": Buy(); break;
            case "buyout": Buyout(); break;
            case "pass": Pass(); break;
            case "pay": ChoosePay(); break;
            case "draw": ChooseDraw(); break;
            case "build": BuildLevel(arg); break;
            case "sell": Sell(arg); break;
            case "end": In(Phase.End); NextTurn(); break;
            default: throw new RuleException("unknown-action");
        }
    }

    /// <summary>Abandon ou exclusion, possible à tout moment.</summary>
    public void Resign(int player)
    {
        if (Phase == Phase.Over) return;
        var p = Players.FirstOrDefault(x => x.Id == player) ?? throw new RuleException("unknown-player");
        if (p.Out) return;
        Eliminate(p, null);
    }

    void Roll()
    {
        In(Phase.Roll);
        var p = Current;
        int a = _die(), b = _die();
        Dice = (a, b);
        Card = null;
        var twin = a == b;
        Add("roll", p, amount: a + b, dice: [a, b]);

        if (p.Jailed)
        {
            p.JailTries++;
            // Le double libère, la troisième tentative aussi ; aucun des deux ne fait rejouer.
            if (!twin && p.JailTries < MaxJailTries) { Finish(); return; }
            Free(p);
        }
        else if (twin)
        {
            if (++_doubles == 3) { GoToJail(p); Finish(); return; }
            _again = true;
        }
        else _again = false;

        Advance(p, a + b);
    }

    void PayBail()
    {
        In(Phase.Roll);
        Require(Current.Jailed, "not-jailed");
        Require(Current.Cash >= Bail, "no-cash");
        Current.Cash -= Bail;
        Add("bail", Current, amount: Bail);
        Free(Current);
    }

    void UseJailCard()
    {
        In(Phase.Roll);
        Require(Current.Jailed, "not-jailed");
        Require(Current.JailCards.Count > 0, "no-card");
        var id = Current.JailCards[0];
        Current.JailCards.RemoveAt(0);
        DeckOf(id).Enqueue(id);
        Add("jailcard", Current, id);
        Free(Current);
    }

    void Buy()
    {
        In(Phase.Buy);
        Require(Current.Cash >= Here.Price, "no-cash");
        Current.Cash -= Here.Price;
        _deeds[Here.Id] = new Deed(Current.Id);
        Add("buy", Current, Here.Id, Here.Price);
        if (!TryWin(Current)) Finish();
    }

    /// <summary>
    /// Rachat de la rue où l'on vient de payer le loyer, au double de ce qu'elle a coûté.
    /// Ses diplômes sont payés au vendeur, mais ne suivent pas : la rue repart nue.
    /// </summary>
    void Buyout()
    {
        In(Phase.Buyout);
        var price = BuyoutPrice(Here);
        Require(Current.Cash >= price, "no-cash");
        var deed = _deeds[Here.Id];
        var seller = deed.Owner;
        Current.Cash -= price;
        Players[seller].Cash += price;
        deed.Owner = Current.Id;
        deed.Level = 0;
        Add("buyout", Current, Here.Id, price, seller);
        if (!TryWin(Current)) Finish();
    }

    void Pass()
    {
        Require(Phase is Phase.Buy or Phase.Buyout, "wrong-phase");
        Add("pass", Current, Here.Id);
        Finish();
    }

    void ChoosePay()
    {
        In(Phase.Choice);
        if (Charge(Current, Board.Cards[Card!].A, null)) Finish();
    }

    void ChooseDraw()
    {
        In(Phase.Choice);
        Draw(_ch);
    }

    void BuildLevel(string? id)
    {
        Require(Phase is Phase.Roll or Phase.End, "wrong-phase");
        var (cell, deed) = Mine(id);
        Require(cell.Kind == CellKind.Street, "not-a-street");
        Require(OwnsGroup(Current.Id, cell.Group), "group-incomplete");
        Require(deed.Level < Board.MaxLevel, "max-level");
        Require(Current.Cash >= cell.LevelCost, "no-cash");
        Current.Cash -= cell.LevelCost;
        deed.Level++;
        Add("build", Current, cell.Id, cell.LevelCost);
    }

    /// <summary>Revend à moitié prix le dernier niveau de la rue, ou la case elle-même si elle est nue.</summary>
    void Sell(string? id)
    {
        Require(Phase is Phase.Roll or Phase.End or Phase.Debt, "wrong-phase");
        var (cell, deed) = Mine(id);
        var gain = (deed.Level > 0 ? cell.LevelCost : cell.Price) / 2;
        if (deed.Level > 0) deed.Level--;
        else _deeds.Remove(cell.Id);
        Current.Cash += gain;
        Add("sell", Current, cell.Id, gain);
        if (Phase == Phase.Debt) SettleDebt();
    }

    // ── Déplacement ──────────────────────────────────────────────────────────

    void Advance(Player p, int steps)
    {
        var count = Board.Cells.Count;
        var to = p.Pos + steps;
        p.Pos = (to + count) % count;
        // Le salaire ne tombe qu'en avançant : reculer jusqu'à Départ ne rapporte rien.
        if (to >= count)
        {
            p.Cash += Salary;
            Add("salary", p, amount: Salary);
        }
        Land(p);
    }

    void Land(Player p)
    {
        var cell = Here;
        Add("land", p, cell.Id);
        switch (cell.Kind)
        {
            case CellKind.Street or CellKind.Station or CellKind.Utility: LandOnProperty(p, cell); return;
            case CellKind.Tax: if (Charge(p, cell.Price, null)) Finish(); return;
            case CellKind.GoToJail: GoToJail(p); Finish(); return;
            case CellKind.DrawCh: Draw(_ch); return;
            case CellKind.DrawCo: Draw(_co); return;
            default: Finish(); return;
        }
    }

    void LandOnProperty(Player p, Cell cell)
    {
        if (!_deeds.TryGetValue(cell.Id, out var deed))
        {
            if (p.Cash >= cell.Price) Phase = Phase.Buy;
            else Finish();
            return;
        }
        if (deed.Owner == p.Id) { Finish(); return; }

        if (!Charge(p, RentOf(cell), deed.Owner)) return;
        if (cell.Kind == CellKind.Street && deed.Level < Board.MaxLevel && p.Cash >= BuyoutPrice(cell)) Phase = Phase.Buyout;
        else Finish();
    }

    void Draw(Queue<string> deck)
    {
        var p = Current;
        var card = Board.Cards[deck.Dequeue()];
        Card = card.Id;
        Add("card", p, card.Id);
        if (card.Op == CardOp.JailFree) p.JailCards.Add(card.Id);
        else deck.Enqueue(card.Id);

        switch (card.Op)
        {
            case CardOp.Money when card.A < 0: if (Charge(p, -card.A, null)) Finish(); return;
            case CardOp.Money: p.Cash += card.A; Finish(); return;
            case CardOp.Step: Advance(p, card.A); return;
            case CardOp.GoTo:
                var count = Board.Cells.Count;
                Advance(p, (Board.ById[card.Target!].Index - p.Pos + count) % count);
                return;
            case CardOp.Jail: GoToJail(p); Finish(); return;
            case CardOp.Repairs:
                var cost = _deeds.Values.Where(d => d.Owner == p.Id).Sum(d => d.Level == Board.MaxLevel ? card.B : d.Level * card.A);
                if (Charge(p, cost, null)) Finish();
                return;
            case CardOp.FromEach:
                // Un joueur à sec donne ce qu'il a : pas de dette hors de son tour.
                foreach (var other in Players.Where(o => !o.Out && o != p))
                {
                    var gift = Math.Min(other.Cash, card.A);
                    other.Cash -= gift;
                    p.Cash += gift;
                }
                Finish();
                return;
            case CardOp.PayOrDraw: Phase = Phase.Choice; return;
            default: Finish(); return;
        }
    }

    void GoToJail(Player p)
    {
        p.Pos = Board.JailIndex;
        p.Jailed = true;
        p.JailTries = 0;
        _again = false;
        Add("jail", p);
    }

    void Free(Player p)
    {
        p.Jailed = false;
        p.JailTries = 0;
        Add("free", p);
    }

    // ── Argent ───────────────────────────────────────────────────────────────

    public int RentOf(Cell cell)
    {
        var deed = _deeds[cell.Id];
        return cell.Kind switch
        {
            CellKind.Station => StationRent * Owned(deed.Owner, CellKind.Station),
            CellKind.Utility => (Dice is { } d ? d.A + d.B : 0) * (Owned(deed.Owner, CellKind.Utility) > 1 ? UtilityPairRent : UtilityRent),
            _ when deed.Level == 0 && OwnsGroup(deed.Owner, cell.Group) => cell.StreetRent(0) * 2,
            _ => cell.StreetRent(deed.Level),
        };
    }

    public int BuyoutPrice(Cell cell) => 2 * (cell.Price + _deeds[cell.Id].Level * cell.LevelCost);

    /// <summary>Fait payer, ou ouvre une dette (phase Debt). Vrai si c'est réglé sur-le-champ.</summary>
    bool Charge(Player p, int amount, int? creditor)
    {
        if (amount == 0) return true;
        if (p.Cash >= amount) { Transfer(p, amount, creditor); return true; }
        Debt = new Debt(amount, creditor);
        Phase = Phase.Debt;
        Add("debt", p, amount: amount, other: creditor);
        SettleDebt();
        return false;
    }

    void SettleDebt()
    {
        var (amount, creditor) = Debt!;
        var p = Current;
        if (p.Cash >= amount)
        {
            Debt = null;
            Transfer(p, amount, creditor);
            Finish();
        }
        else if (_deeds.Values.All(d => d.Owner != p.Id)) Eliminate(p, creditor);
    }

    void Transfer(Player p, int amount, int? creditor)
    {
        p.Cash -= amount;
        if (creditor is { } c) Players[c].Cash += amount;
        Add("pay", p, amount: amount, other: creditor);
    }

    /// <summary>Sort un joueur : son argent va au créancier, ses cases redeviennent libres.</summary>
    void Eliminate(Player p, int? creditor)
    {
        if (creditor is { } c) Players[c].Cash += p.Cash;
        p.Cash = 0;
        p.Out = true;
        foreach (var id in _deeds.Where(d => d.Value.Owner == p.Id).Select(d => d.Key).ToList()) _deeds.Remove(id);
        foreach (var id in p.JailCards) DeckOf(id).Enqueue(id);
        p.JailCards.Clear();
        Add("out", p, other: creditor);

        if (Players.Count(x => !x.Out) <= 1)
        {
            if (Players.FirstOrDefault(x => !x.Out) is { } winner) Win(winner, "last");
            else Phase = Phase.Over;
        }
        else if (p == Current) NextTurn();
        // Rachat proposé sur une case que le départ vient de libérer : plus rien à racheter.
        else if (Phase == Phase.Buyout && !_deeds.ContainsKey(Here.Id)) Finish();
        // Dette envers le joueur parti : elle est due à la banque.
        else if (Debt is { } debt && debt.Creditor == p.Id) Debt = debt with { Creditor = null };
    }

    // ── Victoire ─────────────────────────────────────────────────────────────

    /// <summary>À appeler quand un joueur gagne une case : c'est le seul moment où il peut l'emporter ainsi.</summary>
    bool TryWin(Player p)
    {
        // Chaque groupe tient sur un seul côté du plateau.
        var groups = Board.Cells.Where(c => c.Kind == CellKind.Street).GroupBy(c => c.Group)
            .Select(g => (Side: g.First().Index / 10, Full: OwnsGroup(p.Id, g.Key))).ToList();
        var reason =
            Owned(p.Id, CellKind.Station) == Board.Cells.Count(c => c.Kind == CellKind.Station) ? "stations"
            : groups.GroupBy(g => g.Side).Any(side => side.Count(g => g.Full) >= 2) ? "side"
            : groups.Count(g => g.Full) >= GroupsToWin ? "groups"
            : null;
        if (reason is null) return false;
        Win(p, reason);
        return true;
    }

    void Win(Player p, string reason)
    {
        Phase = Phase.Over;
        Debt = null;
        WonBy = reason;
        _turn = p.Id;
        Add("win", p, reason);
    }

    // ── Tours ────────────────────────────────────────────────────────────────

    /// <summary>Fin de la résolution : on rejoue après un double, sinon on peut construire puis finir.</summary>
    void Finish()
    {
        Phase = _again ? Phase.Roll : Phase.End;
        _again = false;
    }

    void NextTurn()
    {
        do _turn = (_turn + 1) % Players.Count; while (Current.Out);
        _doubles = 0;
        _again = false;
        Debt = null;
        Card = null;
        Dice = null;
        Phase = Phase.Roll;
        Add("turn", Current);
    }

    // ── Outils ───────────────────────────────────────────────────────────────

    (Cell, Deed) Mine(string? id)
    {
        Require(id is not null && Board.ById.ContainsKey(id), "unknown-cell");
        Require(_deeds.TryGetValue(id!, out var deed) && deed.Owner == Current.Id, "not-yours");
        return (Board.ById[id!], deed!);
    }

    bool OwnsGroup(int player, int group) =>
        Board.Cells.Where(c => c.Group == group).All(c => _deeds.TryGetValue(c.Id, out var d) && d.Owner == player);

    int Owned(int player, CellKind kind) =>
        _deeds.Count(d => d.Value.Owner == player && Board.ById[d.Key].Kind == kind);

    Queue<string> DeckOf(string card) => card.StartsWith("CH", StringComparison.Ordinal) ? _ch : _co;

    void In(Phase phase) => Require(Phase == phase, "wrong-phase");

    static void Require(bool ok, string code)
    {
        if (!ok) throw new RuleException(code);
    }

    void Add(string type, Player p, string? reference = null, int amount = 0, int? other = null, int[]? dice = null)
    {
        _log.Add(new LogEntry(++_logCount, type, p.Id, p.Pos, reference, amount, other, dice));
        if (_log.Count > LogSize) _log.RemoveAt(0);
    }
}
