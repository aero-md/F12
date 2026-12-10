using System.Text.Json;
using F12.Projects.Monopepsi;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;

namespace F12.Tests;

public sealed class MonopepsiGameTests
{
    /// <summary>Partie aux dés pipés. Les paquets restent dans l'ordre CH01, CH02… sauf <paramref name="top"/>, mis dessus.</summary>
    static Game New(int[] dice, int players = 2, params string[] top)
    {
        var queue = new Queue<int>(dice);
        return new Game(Enumerable.Range(0, players).Select(i => $"J{i}"), () => queue.Dequeue(), ids =>
        {
            foreach (var id in top.Where(ids.Contains).Reverse()) ids.AsSpan().Sort((a, b) => (b == id).CompareTo(a == id));
        });
    }

    static void Do(Game g, params string[] actions)
    {
        foreach (var a in actions)
        {
            var parts = a.Split(' ');
            g.Act(g.Current.Id, parts[0], parts.ElementAtOrDefault(1));
        }
    }

    static void Refused(string code, Action act) => Assert.Equal(code, Assert.Throws<RuleException>(act).Message);

    [Fact]
    public void Board_is_complete()
    {
        Assert.Equal(40, Board.Cells.Count);
        Assert.Equal(Enumerable.Range(0, 40), Board.Cells.Select(c => c.Index));
        Assert.Equal(22, Board.Cells.Count(c => c.Kind == CellKind.Street));
        Assert.Equal("RU17", Board.Cells[^1].Id);
        Assert.Equal(16, Board.Cards.Keys.Count(k => k.StartsWith("CH")));
        Assert.Equal(16, Board.Cards.Keys.Count(k => k.StartsWith("CO")));
        Assert.All(Board.Cards.Values.Where(c => c.Target is not null), c => Assert.True(Board.ById.ContainsKey(c.Target!)));
    }

    [Theory]
    [InlineData("RU08", 1_000, 3_000, 9_000, 17_500, 28_000, 4_000)]
    [InlineData("RU12", 1_000, 3_500, 10_000, 20_000, 31_500, 4_500)]
    [InlineData("RU16", 2_000, 7_000, 20_000, 39_500, 63_000, 9_000)]
    [InlineData("RU17", 4_000, 17_000, 46_000, 92_500, 147_000, 21_000)]
    public void Street_rents_match_the_published_table(string id, int bare, int l1, int l2, int l3, int title, int cost)
    {
        var c = Board.ById[id];
        Assert.Equal([bare, l1, l2, l3, title], Enumerable.Range(0, 5).Select(c.StreetRent));
        Assert.Equal(cost, c.LevelCost);
    }

    [Fact]
    public void Buy_then_rent_then_buyout_at_twice_the_cost()
    {
        var g = New([1, 4, 1, 4]);
        Do(g, "roll");
        Assert.Equal(Phase.Buy, g.Phase);
        Do(g, "buy", "end");
        Assert.Equal(109_000, g.Players[0].Cash);

        Do(g, "roll"); // loyer nu : 1 000
        Assert.Equal((110_000, 119_000), (g.Players[0].Cash, g.Players[1].Cash));
        Assert.Equal(Phase.Buyout, g.Phase);
        Do(g, "buyout");
        Assert.Equal(1, g.Deeds["RU09"].Owner);
        Assert.Equal((132_000, 97_000), (g.Players[0].Cash, g.Players[1].Cash));
        Assert.Equal(Phase.End, g.Phase);
    }

    [Fact]
    public void Buyout_pays_for_the_diplomas_but_wipes_them()
    {
        var g = New([1, 1], players: 2);
        Give(g, "RU12", 1);
        g.Deeds["RU12"].Level = 1;
        Do(g, "roll"); // loyer : 3 500
        Assert.Equal(Phase.Buyout, g.Phase);
        Do(g, "buyout"); // 2 × (9 000 + 4 500)
        Assert.Equal((0, 0), (g.Deeds["RU12"].Owner, g.Deeds["RU12"].Level));
        Assert.Equal((120_000 - 3_500 - 27_000, 120_000 + 3_500 + 27_000), (g.Players[0].Cash, g.Players[1].Cash));
    }

    [Theory]
    [InlineData("side", "RU08 RU12 RU09 RU15")]                      // les deux groupes d'un côté
    [InlineData("groups", "RU09 RU15 RU11 RU13 RU22 RU05 RU19 RU20")] // trois groupes, trois côtés
    [InlineData(null, "RU09 RU15 RU11 RU13 RU22")]                   // deux groupes, deux côtés
    [InlineData(null, "RU08 RU12")]                                  // il manque RU15
    public void Complete_groups_win(string? reason, string owned)
    {
        var g = New([2, 4]); // case 6 : RU14
        foreach (var id in owned.Split(' ')) Give(g, id, 0);
        Do(g, "roll", "buy");
        Assert.Equal(reason, g.WonBy);
        Assert.Equal(reason is null ? Phase.End : Phase.Over, g.Phase);
        if (reason is not null) Assert.Equal(("win", reason), (g.Log[^1].Type, g.Log[^1].Ref));
    }

    [Fact]
    public void All_stations_win()
    {
        var g = New([1, 3]); // case 4 : GA1
        foreach (var id in new[] { "GA2", "GA3", "GA4" }) Give(g, id, 0);
        Do(g, "roll", "buy");
        Assert.Equal((Phase.Over, "stations", 0), (g.Phase, g.WonBy, g.Current.Id));
    }

    [Fact]
    public void A_buyout_can_win_too()
    {
        var g = New([2, 4]);
        foreach (var id in new[] { "RU08", "RU12", "RU09", "RU15" }) Give(g, id, 0);
        Give(g, "RU14", 1);
        Do(g, "roll", "buyout");
        Assert.Equal((Phase.Over, "side"), (g.Phase, g.WonBy));
    }

    /// <summary>Le front rejoue un coup d'après le journal : chaque étape doit y être, à sa place.</summary>
    [Fact]
    public void Log_tells_every_step_of_a_move()
    {
        var g = New([4, 6]);
        Do(g, "roll");
        Assert.Equal([("roll", 0), ("land", 10), ("jail", Board.JailIndex)], g.Log.Select(e => (e.Type, e.Pos)));
        Assert.Equal([4, 6], g.Log[0].Dice!);
        Do(g, "end");
        Assert.Null(g.Dice);
    }

    [Fact]
    public void Full_group_doubles_bare_rent_then_allows_building()
    {
        var g = New([]);
        foreach (var id in new[] { "RU08", "RU12" }) Give(g, id, 0);
        Assert.Equal(2_000, g.RentOf(Board.ById["RU08"]));
        Do(g, "build RU08");
        Assert.Equal(3_000, g.RentOf(Board.ById["RU08"]));
        Assert.Equal(116_000, g.Players[0].Cash);
        Refused("not-yours", () => Do(g, "build RU09"));
        Do(g, "build RU08", "build RU08", "build RU08");
        Assert.Equal(28_000, g.RentOf(Board.ById["RU08"]));
        Refused("max-level", () => Do(g, "build RU08"));
        Do(g, "sell RU08"); // le titre se revend 2 000, moitié d'un niveau
        Assert.Equal(3, g.Deeds["RU08"].Level);
        Assert.Equal(106_000, g.Players[0].Cash);
    }

    [Fact]
    public void Building_needs_the_whole_group()
    {
        var g = New([]);
        Give(g, "RU08", 0);
        Refused("group-incomplete", () => Do(g, "build RU08"));
    }

    [Fact]
    public void Stations_and_utilities_scale_with_ownership()
    {
        var g = New([1, 2]);
        Give(g, "GA1", 0);
        Assert.Equal(4_000, g.RentOf(Board.ById["GA1"]));
        Give(g, "GA2", 0);
        Assert.Equal(8_000, g.RentOf(Board.ById["GA1"]));
        Do(g, "roll");
        Give(g, "CP1", 0);
        Assert.Equal(1_500, g.RentOf(Board.ById["CP1"]));
        Give(g, "CP2", 0);
        Assert.Equal(4_500, g.RentOf(Board.ById["CP1"]));
    }

    [Fact]
    public void Doubles_roll_again_and_the_third_goes_to_jail()
    {
        var g = New([2, 2, 1, 1, 3, 3], top: "CO05");
        Do(g, "roll", "pass");        // 4 : gare
        Assert.Equal((0, Phase.Roll), (g.Current.Id, g.Phase));
        Do(g, "roll", "pass", "roll"); // 6, puis troisième double
        Assert.True(g.Players[0].Jailed);
        Assert.Equal(Board.JailIndex, g.Players[0].Pos);
        Assert.Equal(Phase.End, g.Phase);
    }

    [Fact]
    public void Jail_is_left_by_bail_double_or_third_try()
    {
        var g = New([4, 6, 4, 6, 1, 3], players: 2);
        Do(g, "roll", "end", "roll", "end"); // les deux tombent sur « aller en prison »
        Assert.All(g.Players, p => Assert.True(p.Jailed));
        Do(g, "bail");
        Assert.False(g.Players[0].Jailed);
        Assert.Equal(115_000, g.Players[0].Cash);
        Do(g, "roll");
        Assert.Equal(34, g.Players[0].Pos);

        var twin = New([4, 6, 4, 6, 2, 2]);
        Do(twin, "roll", "end", "roll", "end", "roll");
        Assert.Equal((false, 34), (twin.Players[0].Jailed, twin.Players[0].Pos));
        Do(twin, "pass");
        Assert.Equal(Phase.End, twin.Phase); // ce double-là ne fait pas rejouer

        var third = New([4, 6, 4, 6, 1, 2, 1, 2, 1, 2, 1, 2, 1, 3]);
        Do(third, "roll", "end", "roll", "end", "roll", "end", "roll", "end", "roll", "end", "roll", "end", "roll");
        Assert.Equal((false, 34), (third.Players[0].Jailed, third.Players[0].Pos));
    }

    [Fact]
    public void Passing_start_pays_once_and_going_backwards_never()
    {
        var forward = New([3, 5], top: "CH03"); // carte « aller à Départ »
        Do(forward, "roll");
        Assert.Equal((0, 140_000), (forward.Players[0].Pos, forward.Players[0].Cash));

        var back = New([1, 2], top: "CO03"); // case 3, recule de 3
        Do(back, "roll");
        Assert.Equal((0, 120_000), (back.Players[0].Pos, back.Players[0].Cash));
    }

    [Fact]
    public void Jail_card_is_kept_then_used()
    {
        var g = New([3, 5, 4, 6, 4, 6, 1, 3], top: ["CH14"]);
        Do(g, "roll");
        Assert.Equal(["CH14"], g.Players[0].JailCards);
        Do(g, "end", "roll", "end"); // J1 part en prison
        g.Players[0].Pos = 0;
        Refused("not-jailed", () => Do(g, "jailcard"));
        Do(g, "roll", "end"); // J0 aussi
        Refused("no-card", () => Do(g, "jailcard")); // J1 n'en a pas
        Do(g, "bail", "roll", "pass", "end");
        Do(g, "jailcard");
        Assert.False(g.Players[0].Jailed);
        Assert.Empty(g.Players[0].JailCards);
        Assert.Equal(Phase.Roll, g.Phase);
    }

    [Fact]
    public void Pay_or_draw_card_waits_for_a_choice()
    {
        var pay = New([1, 2], top: "CO01");
        Do(pay, "roll");
        Assert.Equal(Phase.Choice, pay.Phase);
        Do(pay, "pay");
        Assert.Equal((115_000, Phase.End), (pay.Players[0].Cash, pay.Phase));

        var draw = New([1, 2], top: ["CO01", "CH16"]);
        Do(draw, "roll", "draw");
        Assert.Equal((130_000, "CH16"), (draw.Players[0].Cash, draw.Card));
    }

    [Fact]
    public void Debt_is_settled_by_selling()
    {
        var g = New([1, 4]);
        Give(g, "RU17", 0);
        Give(g, "RU09", 1);
        g.Players[0].Cash = 500;
        Do(g, "roll");
        Assert.Equal((Phase.Debt, 1_000), (g.Phase, g.Debt!.Amount));
        Refused("wrong-phase", () => Do(g, "end"));
        Do(g, "sell RU17");
        Assert.Null(g.Debt);
        Assert.Equal((20_500, 121_000), (g.Players[0].Cash, g.Players[1].Cash));
        Assert.Equal(Phase.End, g.Phase);
    }

    [Fact]
    public void Nothing_left_to_sell_means_out_and_the_last_one_wins()
    {
        var g = New([1, 4]);
        Give(g, "RU09", 1);
        g.Players[0].Cash = 500;
        Do(g, "roll");
        Assert.True(g.Players[0].Out);
        Assert.Equal((Phase.Over, 1, 120_500), (g.Phase, g.Current.Id, g.Players[1].Cash));
        Refused("over", () => g.Act(1, "roll", null));
    }

    [Fact]
    public void Resigning_out_of_turn_frees_the_properties()
    {
        var g = New([1, 4], players: 3);
        Give(g, "RU09", 2);
        Do(g, "roll");
        Assert.Equal(Phase.Buyout, g.Phase);
        g.Resign(2);
        Assert.False(g.Deeds.ContainsKey("RU09"));
        Assert.Equal((Phase.End, 0), (g.Phase, g.Current.Id));
        Do(g, "end");
        Assert.Equal(1, g.Current.Id);
        g.Resign(1);
        Assert.Equal(Phase.Over, g.Phase);
    }

    /// <summary>Des parties entières au hasard : aucun blocage, jamais d'argent négatif ni de case à un joueur sorti.</summary>
    [Fact]
    public void Random_games_never_get_stuck()
    {
        var finished = 0;
        for (var seed = 0; seed < 200; seed++)
        {
            var rnd = new Random(seed);
            var g = new Game(["a", "b", "c", "d"], () => rnd.Next(1, 7), rnd.Shuffle);
            for (var i = 0; i < 6_000 && g.Phase != Phase.Over; i++)
            {
                var me = g.Current;
                var mine = g.Deeds.Where(d => d.Value.Owner == me.Id).Select(d => d.Key).ToList();
                if (g.Phase is Phase.Roll or Phase.End)
                    foreach (var id in mine)
                        if (Board.ById[id].Kind == CellKind.Street && me.Cash > 30_000)
                            try { g.Act(me.Id, "build", id); } catch (RuleException) { }
                g.Act(me.Id, g.Phase switch
                {
                    Phase.Roll when me.Jailed && me.JailCards.Count > 0 => "jailcard",
                    Phase.Roll => "roll",
                    Phase.Buy => "buy",
                    Phase.Buyout => rnd.Next(3) == 0 ? "buyout" : "pass",
                    Phase.Choice => rnd.Next(2) == 0 ? "pay" : "draw",
                    Phase.Debt => "sell",
                    _ => "end",
                }, g.Phase == Phase.Debt ? mine[rnd.Next(mine.Count)] : null);

                Assert.All(g.Players, p => Assert.True(p.Cash >= 0));
                Assert.All(g.Deeds.Values, d => Assert.False(g.Players[d.Owner].Out));
                Assert.All(g.Players, p => Assert.InRange(p.Pos, 0, 39));
            }
            if (g.Phase == Phase.Over) finished++;
        }
        Assert.Equal(200, finished);
    }

    /// <summary>Attribue une case sans passer par les dés.</summary>
    static void Give(Game g, string id, int owner) =>
        ((Dictionary<string, Deed>)g.Deeds)[id] = new Deed(owner);
}

public sealed class MonopepsiHubTests(SiteFixture fixture) : IClassFixture<SiteFixture>
{
    sealed class Client(HubConnection hub) : IAsyncDisposable
    {
        public HubConnection Hub => hub;
        public JsonElement State { get; set; }
        public bool Kicked { get; set; }
        public async Task<Ticket> Enter(string method, params object?[] args) => (await Call(method, args))!;
        public Task<Ticket?> Act(string action, string? arg = null) => Call("Act", action, arg);

        public async Task<Ticket?> Call(string method, params object?[] args)
        {
            var reply = await hub.InvokeCoreAsync<Reply>(method, args);
            return reply.Error is null ? reply.Ticket : throw new RuleException(reply.Error);
        }

        public async Task Until(Func<JsonElement, bool> ok)
        {
            for (var i = 0; i < 100; i++)
            {
                if (State.ValueKind == JsonValueKind.Object && ok(State)) return;
                await Task.Delay(50);
            }
            Assert.Fail("État attendu jamais reçu : " + State);
        }

        public ValueTask DisposeAsync() => hub.DisposeAsync();
    }

    async Task<Client> Connect()
    {
        var hub = new HubConnectionBuilder().WithUrl("http://localhost/api/monopepsi/hub", o =>
        {
            o.HttpMessageHandlerFactory = _ => fixture.Factory.Server.CreateHandler();
            o.Transports = HttpTransportType.LongPolling;
        }).Build();
        var client = new Client(hub);
        hub.On<JsonElement>("state", s => client.State = s);
        hub.On("kicked", () => client.Kicked = true);
        await hub.StartAsync();
        return client;
    }

    static async Task Refused(string code, Func<Task> act) =>
        Assert.Equal(code, (await Assert.ThrowsAsync<RuleException>(act)).Message);

    static int Seats(JsonElement s) => s.GetProperty("seats").GetArrayLength();

    [Fact]
    public async Task Two_players_join_start_and_play()
    {
        await using var a = await Connect();
        await using var b = await Connect();
        var ticket = await a.Enter("Create", "Ana");
        Assert.Matches("^[A-Z2-9]{6}$", ticket.Code);
        await Refused("not-enough-players", () => a.Call("Start"));
        await Refused("name-taken", () => b.Enter("Join", ticket.Code, "ana"));
        await b.Enter("Join", ticket.Code.ToLowerInvariant(), "Bob");
        await a.Until(s => Seats(s) == 2);
        await Refused("not-host", () => b.Call("Start"));

        await a.Call("Start");
        await b.Until(s => s.GetProperty("game").ValueKind == JsonValueKind.Object);
        Assert.Equal("roll", b.State.GetProperty("game").GetProperty("phase").GetString());
        Assert.Equal(1, b.State.GetProperty("you").GetInt32());
        await Refused("not-your-turn", () => b.Act("roll"));
        await a.Act("roll");
        await b.Until(s => s.GetProperty("game").GetProperty("dice").ValueKind == JsonValueKind.Array);

        // Le jeton de reprise est un secret : il ne circule jamais dans l'état.
        Assert.DoesNotContain(ticket.Token, b.State.ToString());
    }

    [Fact]
    public async Task A_dropped_player_gets_the_seat_back_with_the_token()
    {
        await using var a = await Connect();
        var ta = await a.Enter("Create", "Ana");
        var b = await Connect();
        var tb = await b.Enter("Join", ta.Code, "Bob");
        await a.Until(s => Seats(s) == 2);
        await b.DisposeAsync();
        await a.Until(s => !s.GetProperty("seats")[1].GetProperty("online").GetBoolean());

        await using var again = await Connect();
        await Refused("unknown-token", () => again.Enter("Resume", ta.Code, "nope"));
        Assert.Equal(1, (await again.Enter("Resume", ta.Code, tb.Token)).Seat);
        await a.Until(s => s.GetProperty("seats")[1].GetProperty("online").GetBoolean());
    }

    [Fact]
    public async Task Host_kicks_from_the_lobby()
    {
        await using var a = await Connect();
        await using var b = await Connect();
        await using var c = await Connect();
        var t = await a.Enter("Create", "Ana");
        await b.Enter("Join", t.Code, "Bob");
        await c.Enter("Join", t.Code, "Cle");
        await Refused("not-host", () => b.Call("Kick", 2));
        await a.Call("Kick", 1);
        await c.Until(s => Seats(s) == 2 && s.GetProperty("you").GetInt32() == 1);
        for (var i = 0; i < 100 && !b.Kicked; i++) await Task.Delay(50);
        Assert.True(b.Kicked);
        await Refused("not-in-room", () => b.Act("roll"));
    }

    [Fact]
    public async Task Leaving_frees_the_seat_then_resigns_once_started()
    {
        await using var a = await Connect();
        await using var b = await Connect();
        var t = await a.Enter("Create", "Ana");
        Assert.Equal(40, (await a.Hub.InvokeAsync<JsonElement>("GetBoard")).GetArrayLength());
        await b.Enter("Join", t.Code, "Bob");
        await b.Call("Leave");
        await a.Until(s => Seats(s) == 1);
        await b.Enter("Join", t.Code, "Bob");
        await a.Call("Start");
        await b.Call("Leave");
        await a.Until(s => s.GetProperty("game").GetProperty("phase").GetString() == "over");
        await Refused("not-enough-players", () => a.Call("Start"));
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("un pseudo beaucoup trop long")]
    public async Task Bad_names_are_refused(string name)
    {
        await using var a = await Connect();
        await Refused("bad-name", () => a.Enter("Create", name));
    }

    [Fact]
    public async Task Unknown_room_is_refused()
    {
        await using var a = await Connect();
        await Refused("unknown-room", () => a.Enter("Join", "ZZZZZZ", "Ana"));
    }
}
