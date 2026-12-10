using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.SignalR;

namespace F12.Projects.Monopepsi;

/// <summary>Ce que reçoit un joueur en entrant : à garder pour reprendre sa place.</summary>
public sealed record Ticket(string Code, int Seat, string Token);

/// <summary>
/// Réponse à un appel. Un refus (coup interdit, salon inconnu…) est un cas normal : il revient ici
/// sous forme de code, parce que SignalR journaliserait une exception comme une erreur du serveur.
/// </summary>
public sealed record Reply(string? Error = null, Ticket? Ticket = null);

/// <summary>
/// Temps réel de Monopepsi, sur /api/monopepsi/hub. Une connexion occupe une place dans un salon.
/// Chaque changement envoie « state » (un <see cref="RoomView"/>) à chaque joueur du salon,
/// et « kicked » à celui qui perd sa place.
/// </summary>
public sealed class MonopepsiHub(RoomRegistry rooms) : Hub
{
    const string RoomKey = "room";
    const int MaxName = 20;

    public Task<Reply> Create(string name) => Enter(() =>
    {
        // Pseudo vérifié d'abord : un refus ne laisse pas un salon vide derrière lui.
        var clean = Clean(name);
        var room = rooms.Create();
        return (room, room.Join(clean, Context.ConnectionId));
    });

    public Task<Reply> Join(string code, string name) => Enter(() =>
    {
        var room = rooms.Find(code);
        return (room, room.Join(Clean(name), Context.ConnectionId));
    });

    public Task<Reply> Resume(string code, string token) => Enter(() =>
    {
        var room = rooms.Find(code);
        return (room, room.Resume(token, Context.ConnectionId));
    });

    public IReadOnlyList<CellView> GetBoard() => CellView.All;

    public async Task<Reply> Leave()
    {
        var reply = await Change(r => r.Leave(Context.ConnectionId));
        if (reply.Error is null) Context.Items.Remove(RoomKey);
        return reply;
    }

    public Task<Reply> Start() => Change(r => r.Start(Context.ConnectionId));

    public Task<Reply> Act(string action, string? arg) => Change(r => r.Act(Context.ConnectionId, action, arg));

    public async Task<Reply> Kick(int seat)
    {
        string? kicked = null;
        var reply = await Change(r => kicked = r.Kick(Context.ConnectionId, seat));
        if (kicked is not null) await Clients.Client(kicked).SendAsync("kicked");
        return reply;
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        if (Context.Items.TryGetValue(RoomKey, out var o) && o is Room room)
        {
            room.Disconnect(Context.ConnectionId);
            await Broadcast(room);
        }
        await base.OnDisconnectedAsync(exception);
    }

    async Task<Reply> Enter(Func<(Room, Seat)> sit)
    {
        Room room;
        Seat seat;
        try
        {
            if (Context.Items.ContainsKey(RoomKey)) throw new RuleException("already-in-room");
            (room, seat) = sit();
        }
        catch (RuleException e) { return new Reply(e.Message); }

        Context.Items[RoomKey] = room;
        await Broadcast(room);
        return new Reply(Ticket: new Ticket(room.Code, seat.Id, seat.Token));
    }

    async Task<Reply> Change(Action<Room> change)
    {
        Room room;
        try
        {
            room = Context.Items.TryGetValue(RoomKey, out var o) && o is Room r ? r : throw new RuleException("not-in-room");
            change(room);
        }
        catch (RuleException e) { return new Reply(e.Message); }

        await Broadcast(room);
        return new Reply();
    }

    Task Broadcast(Room room) =>
        Task.WhenAll(room.Views().Select(v => Clients.Client(v.Connection).SendAsync("state", v.View)));

    static string Clean(string? name)
    {
        var n = string.Concat((name ?? "").Where(c => !char.IsControl(c))).Trim();
        return n.Length is > 0 and <= MaxName ? n : throw new RuleException("bad-name");
    }
}
public static class MonopepsiSetup
{
    public static IServiceCollection AddMonopepsi(this IServiceCollection services)
    {
        services.AddSingleton<RoomRegistry>();
        services.AddSignalR(o => o.MaximumReceiveMessageSize = 4 * 1024)
            .AddJsonProtocol(j => j.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase)));
        return services;
    }

    public static void MapMonopepsi(this IEndpointRouteBuilder app) => app.MapHub<MonopepsiHub>("/api/monopepsi/hub");
}
