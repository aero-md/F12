using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;

namespace F12.Unlisted;

/// <summary>
/// Empreinte large : plusieurs clés indépendantes. Un échec les incrémente toutes, et il
/// suffit qu'UNE soit verrouillée pour bloquer — changer d'IP ne suffit pas, changer de
/// navigateur non plus.
/// </summary>
public sealed record Client(string Ip, string[] Keys)
{
    public static Client From(HttpContext ctx, LockOptions o)
    {
        var ip = RealIp(ctx);
        var v4 = ip.AddressFamily == AddressFamily.InterNetwork;
        var keys = new List<string>(3)
        {
            // En IPv6 un hôte dispose en général d'un /64 entier : c'est lui « l'adresse ».
            "ip:" + (v4 ? ip.ToString() : Mask(ip, 64)),
            "net:" + Mask(ip, v4 ? o.Ipv4NetPrefix : o.Ipv6NetPrefix),
        };
        if (o.HeaderFingerprint) keys.Add("fp:" + HeaderHash(ctx.Request.Headers));
        return new Client(ip.ToString(), [.. keys]);
    }

    // Derrière Caddy + cloudflared, la connexion vient de la boucle locale et l'IP réelle
    // est dans CF-Connecting-IP (réécrit par Cloudflare, non falsifiable depuis Internet).
    // Le service n'écoute que sur 127.0.0.1 : rien d'autre ne peut fournir cet en-tête.
    static IPAddress RealIp(HttpContext ctx)
    {
        var remote = ctx.Connection.RemoteIpAddress ?? IPAddress.Loopback;
        if (IPAddress.IsLoopback(remote)
            && IPAddress.TryParse(ctx.Request.Headers["CF-Connecting-IP"].ToString(), out var cf))
            remote = cf;
        return remote.IsIPv4MappedToIPv6 ? remote.MapToIPv4() : remote;
    }

    static string Mask(IPAddress ip, int bits)
    {
        var b = ip.GetAddressBytes();
        bits = Math.Clamp(bits, 0, b.Length * 8);
        for (var i = 0; i < b.Length; i++)
        {
            var keep = Math.Clamp(bits - i * 8, 0, 8);
            b[i] &= (byte)(0xFF << (8 - keep));
        }
        return $"{new IPAddress(b)}/{bits}";
    }

    static string HeaderHash(IHeaderDictionary h)
    {
        var s = string.Join('\n',
            h.UserAgent.ToString(), h.AcceptLanguage.ToString(),
            h["Sec-CH-UA"].ToString(), h["Sec-CH-UA-Platform"].ToString(), h["Sec-CH-UA-Mobile"].ToString(),
            h["CF-IPCountry"].ToString());
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(s)), 0, 8);
    }
}

/// <summary>
/// Compteurs d'échecs et verrous, en mémoire : un redémarrage du service efface tout (c'est
/// aussi la procédure pour se débloquer soi-même).
/// </summary>
public sealed class Guard(IOptions<F12Options> options, TimeProvider clock, ILogger<Guard> log)
{
    sealed class Entry
    {
        public int Failures;
        public DateTimeOffset Last;
        public DateTimeOffset LockedUntil;
    }

    readonly ConcurrentDictionary<string, Entry> _entries = new();
    DateTimeOffset _lastSweep;

    LockOptions O => options.Value.Lock;

    public bool IsLocked(Client c)
    {
        var now = clock.GetUtcNow();
        foreach (var k in c.Keys)
            if (_entries.TryGetValue(k, out var e) && e.LockedUntil > now) return true;
        return false;
    }

    public void Fail(Client c, string via)
    {
        var o = O;
        var now = clock.GetUtcNow();
        if (now - _lastSweep > TimeSpan.FromMinutes(10)) Sweep(now);

        var worst = TimeSpan.Zero;
        var worstCount = 0;
        foreach (var k in c.Keys)
        {
            // Garde-fou mémoire : au-delà du plafond, on ne crée plus de clé par IP
            // (les clés réseau et navigateur, elles, continuent de compter).
            if (_entries.Count >= o.MaxEntries && k.StartsWith("ip:") && !_entries.ContainsKey(k)) continue;

            var e = _entries.GetOrAdd(k, _ => new Entry());
            lock (e)
            {
                var quietSince = e.LockedUntil > e.Last ? e.LockedUntil : e.Last;
                if (e.Failures > 0 && now - quietSince > o.Forget) e.Failures = 0;
                e.Failures++;
                e.Last = now;
                var d = LockFor(e.Failures);
                if (d > TimeSpan.Zero) e.LockedUntil = now + d;
                if (d > worst) { worst = d; worstCount = e.Failures; }
            }
        }

        if (worst > TimeSpan.Zero)
            log.LogWarning("Échec ({Via}) {Ip} — {Count} échecs, verrou {Lock} [{Keys}]", via, c.Ip, worstCount, worst, string.Join(' ', c.Keys));
        else
            log.LogInformation("Échec ({Via}) {Ip} [{Keys}]", via, c.Ip, string.Join(' ', c.Keys));
    }

    public void Success(Client c)
    {
        foreach (var k in c.Keys) _entries.TryRemove(k, out _);
    }

    /// <summary>0 jusqu'à FreeFailures, puis BaseLock × 2^(n − FreeFailures − 1), plafonné à MaxLock.</summary>
    public TimeSpan LockFor(int failures)
    {
        var o = O;
        if (failures <= o.FreeFailures) return TimeSpan.Zero;
        // Calcul en double : BaseLock × 2^30 dépasse TimeSpan.MaxValue (l'ancien code levait une
        // OverflowException au 33e échec, et la clé n'était alors plus jamais verrouillée).
        var ticks = o.BaseLock.Ticks * Math.Pow(2, Math.Min(failures - o.FreeFailures - 1, 62));
        return ticks >= o.MaxLock.Ticks ? o.MaxLock : TimeSpan.FromTicks((long)ticks);
    }

    void Sweep(DateTimeOffset now)
    {
        _lastSweep = now;
        foreach (var (k, e) in _entries)
        {
            var quietSince = e.LockedUntil > e.Last ? e.LockedUntil : e.Last;
            if (now - quietSince > O.Forget) _entries.TryRemove(k, out _);
        }
    }
}
