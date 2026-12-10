using System.Collections.Concurrent;
using System.Security.Cryptography;

namespace F12.Projects.Monopepsi;

public sealed class Seat(int id, string name)
{
    public int Id { get; set; } = id;
    public string Name { get; } = name;
    /// <summary>Secret du joueur : lui seul le reçoit, il sert à reprendre sa place.</summary>
    public string Token { get; } = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
    public string? Connection { get; set; }
}

/// <summary>État d'un salon vu par le joueur You. Seq croît : le front ignore un état plus ancien.</summary>
public sealed record RoomView(string Code, int Seq, int You, int Host, IReadOnlyList<SeatView> Seats, GameView? Game);
public sealed record SeatView(int Id, string Name, bool Online);
public sealed record GameView(Phase Phase, int Turn, int[]? Dice, string? Card, Debt? Debt, int? BuyoutPrice, string? WonBy,
    IReadOnlyList<PlayerView> Players, IReadOnlyDictionary<string, DeedView> Deeds, IReadOnlyList<LogEntry> Log);
public sealed record PlayerView(int Id, string Name, int Cash, int Pos, bool Jailed, int JailCards, bool Out);
public sealed record DeedView(int Owner, int Level);

/// <summary>Case envoyée au front à l'entrée : il n'a ainsi aucune règle de prix à recopier.</summary>
public sealed record CellView(int Index, string Id, CellKind Kind, int Price, int Group, int LevelCost, int[] Rents)
{
    public static readonly IReadOnlyList<CellView> All = [.. Board.Cells.Select(c => new CellView(c.Index, c.Id, c.Kind, c.Price, c.Group, c.LevelCost,
        c.Kind == CellKind.Street ? [.. Enumerable.Range(0, Board.MaxLevel + 1).Select(c.StreetRent)] : []))];
}

/// <summary>Un salon : d'abord une salle d'attente, puis une partie. Tous les accès passent par son verrou.</summary>
public sealed class Room(string code, TimeProvider clock)
{
    public const int MinPlayers = 2, MaxPlayers = 6;

    readonly Lock _lock = new();
    readonly List<Seat> _seats = [];
    Game? _game;
    int _seq;

    public string Code { get; } = code;
    public DateTimeOffset LastActivity { get; private set; } = clock.GetUtcNow();

    public Seat Join(string name, string connection)
    {
        lock (_lock)
        {
            if (InGame) throw new RuleException("already-started");
            if (_seats.Count >= MaxPlayers) throw new RuleException("room-full");
            if (_seats.Any(s => s.Name.Equals(name, StringComparison.OrdinalIgnoreCase))) throw new RuleException("name-taken");
            var seat = new Seat(_seats.Count, name) { Connection = connection };
            _seats.Add(seat);
            Touch();
            return seat;
        }
    }

    public Seat Resume(string token, string connection)
    {
        lock (_lock)
        {
            var seat = _seats.FirstOrDefault(s => s.Token == token) ?? throw new RuleException("unknown-token");
            seat.Connection = connection;
            Touch();
            return seat;
        }
    }

    public void Disconnect(string connection)
    {
        lock (_lock)
        {
            // Une reprise a pu remplacer la connexion entre-temps : l'ancienne ne compte plus.
            if (_seats.FirstOrDefault(s => s.Connection == connection) is not { } seat) return;
            seat.Connection = null;
            Touch();
        }
    }

    public void Start(string connection)
    {
        lock (_lock)
        {
            RequireHost(connection);
            // Une partie finie peut être relancée avec les mêmes joueurs.
            if (InGame) throw new RuleException("already-started");
            // Un absent bloquerait la partie à son tour : il perd sa place.
            _seats.RemoveAll(s => s.Connection is null);
            Renumber();
            if (_seats.Count < MinPlayers) throw new RuleException("not-enough-players");
            _game = new Game(_seats.Select(s => s.Name), () => RandomNumberGenerator.GetInt32(1, 7), ids => RandomNumberGenerator.Shuffle<string>(ids));
            Touch();
        }
    }

    public void Act(string connection, string action, string? arg)
    {
        lock (_lock)
        {
            var seat = SeatOf(connection);
            var game = _game ?? throw new RuleException("not-started");
            if (action == "resign") game.Resign(seat.Id);
            else game.Act(seat.Id, action, arg);
            Touch();
        }
    }

    /// <summary>L'hôte sort un joueur : en attente il perd sa place, en partie il est éliminé.</summary>
    /// <returns>La connexion à prévenir, si le joueur a perdu sa place.</returns>
    public string? Kick(string connection, int target)
    {
        lock (_lock)
        {
            RequireHost(connection);
            var seat = _seats.FirstOrDefault(s => s.Id == target) ?? throw new RuleException("unknown-player");
            if (seat.Connection == connection) throw new RuleException("cannot-kick-self");
            if (_game is null)
            {
                _seats.Remove(seat);
                Renumber();
                Touch();
                return seat.Connection;
            }
            _game.Resign(target);
            Touch();
            return null;
        }
    }

    /// <summary>Départ volontaire : place rendue en attente, abandon en partie.</summary>
    public void Leave(string connection)
    {
        lock (_lock)
        {
            var seat = SeatOf(connection);
            if (_game is null)
            {
                _seats.Remove(seat);
                Renumber();
            }
            else
            {
                _game.Resign(seat.Id);
                seat.Connection = null;
            }
            Touch();
        }
    }

    /// <summary>Un état par joueur connecté.</summary>
    public IReadOnlyList<(string Connection, RoomView View)> Views()
    {
        lock (_lock)
        {
            SeatView[] seats = [.. _seats.Select(s => new SeatView(s.Id, s.Name, s.Connection is not null))];
            var game = _game is null ? null : ViewOf(_game);
            var host = Host?.Id ?? 0;
            return [.. _seats.Where(s => s.Connection is not null)
                .Select(s => (s.Connection!, new RoomView(Code, _seq, s.Id, host, seats, game)))];
        }
    }

    static GameView ViewOf(Game g) => new(
        g.Phase, g.Current.Id, g.Dice is { } d ? [d.A, d.B] : null, g.Card, g.Debt,
        g.Phase == Phase.Buyout ? g.BuyoutPrice(Board.Cells[g.Current.Pos]) : null, g.WonBy,
        [.. g.Players.Select(p => new PlayerView(p.Id, p.Name, p.Cash, p.Pos, p.Jailed, p.JailCards.Count, p.Out))],
        g.Deeds.ToDictionary(x => x.Key, x => new DeedView(x.Value.Owner, x.Value.Level)),
        [.. g.Log]);

    /// <summary>Le premier joueur connecté : si l'hôte s'en va, le suivant prend la main.</summary>
    Seat? Host => _seats.FirstOrDefault(s => s.Connection is not null);

    bool InGame => _game is { Phase: not Phase.Over };

    void Renumber()
    {
        for (var i = 0; i < _seats.Count; i++) _seats[i].Id = i;
    }

    Seat SeatOf(string connection) =>
        _seats.FirstOrDefault(s => s.Connection == connection) ?? throw new RuleException("not-in-room");

    void RequireHost(string connection)
    {
        if (SeatOf(connection) != Host) throw new RuleException("not-host");
    }

    void Touch()
    {
        _seq++;
        LastActivity = clock.GetUtcNow();
    }
}

/// <summary>Les salons, en mémoire : un redémarrage du serveur les efface.</summary>
public sealed class RoomRegistry(TimeProvider clock)
{
    public const int MaxRooms = 200;
    static readonly TimeSpan Idle = TimeSpan.FromHours(6);
    // Sans 0/O ni 1/I/L : le code se dicte à voix haute.
    const string Alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

    readonly ConcurrentDictionary<string, Room> _rooms = new();

    public Room Create()
    {
        var limit = clock.GetUtcNow() - Idle;
        foreach (var (code, room) in _rooms)
            if (room.LastActivity < limit) _rooms.TryRemove(code, out _);
        if (_rooms.Count >= MaxRooms) throw new RuleException("server-full");

        while (true)
        {
            var room = new Room(RandomNumberGenerator.GetString(Alphabet, 6), clock);
            if (_rooms.TryAdd(room.Code, room)) return room;
        }
    }

    public Room Find(string? code) =>
        code is not null && _rooms.TryGetValue(code.Trim().ToUpperInvariant(), out var room) ? room : throw new RuleException("unknown-room");
}
