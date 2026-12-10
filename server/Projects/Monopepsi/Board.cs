namespace F12.Projects.Monopepsi;

// Plateau et cartes, par identifiant. Aucun nom ni texte ici : ils vivent dans le repo du front.

public enum CellKind { Start, Street, Station, Utility, DrawCh, DrawCo, Tax, Jail, GoToJail, Rest }

/// <summary>Case du plateau. <paramref name="Price"/> : prix d'achat, ou montant de la taxe.</summary>
public sealed record Cell(int Index, string Id, CellKind Kind, int Price = 0, int Group = -1)
{
    /// <summary>Niveau 0 : nu ; 1 à 3 : diplômes ; 4 : titre. En % du prix.</summary>
    static readonly int[] RentPercent = [10, 40, 110, 220, 350];

    public bool Ownable => Kind is CellKind.Street or CellKind.Station or CellKind.Utility;
    public int LevelCost => Round(Price * 50 / 100);
    public int StreetRent(int level) => Round(Price * RentPercent[level] / 100);

    /// <summary>Arrondi au demi-millier le plus proche.</summary>
    static int Round(int amount) => (amount + 250) / 500 * 500;
}

public enum CardOp { Money, Step, GoTo, Jail, JailFree, Repairs, FromEach, PayOrDraw }

/// <summary>Effet d'une carte. A et B : montants ou nombre de cases selon <paramref name="Op"/>.</summary>
public sealed record Card(string Id, CardOp Op, int A = 0, int B = 0, string? Target = null);

public static class Board
{
    public const int StationPrice = 18_000, UtilityPrice = 14_000;
    public const int MaxLevel = 4;

    public static readonly IReadOnlyList<Cell> Cells = Build();
    public static readonly IReadOnlyDictionary<string, Cell> ById =
        Cells.Where(c => c.Kind is not (CellKind.DrawCh or CellKind.DrawCo)).ToDictionary(c => c.Id);
    public static readonly int JailIndex = Cells.Single(c => c.Kind == CellKind.Jail).Index;

    public static readonly IReadOnlyDictionary<string, Card> Cards = new Card[]
    {
        new("CH01", CardOp.Money, -20_000),
        new("CH02", CardOp.Money, -10_000),
        new("CH03", CardOp.GoTo, Target: "SP1"),
        new("CH04", CardOp.Step, 3),
        new("CH05", CardOp.Step, -3),
        new("CH06", CardOp.Step, 3),
        new("CH07", CardOp.Money, -5_000),
        new("CH08", CardOp.GoTo, Target: "RU02"),
        new("CH09", CardOp.GoTo, Target: "RU01"),
        new("CH10", CardOp.GoTo, Target: "RU09"),
        new("CH11", CardOp.GoTo, Target: "RU19"),
        new("CH12", CardOp.Step, -3),
        new("CH13", CardOp.Jail),
        new("CH14", CardOp.JailFree),
        new("CH15", CardOp.Repairs, 2_000, 10_000),
        new("CH16", CardOp.Money, 10_000),

        new("CO01", CardOp.PayOrDraw, 5_000),
        new("CO02", CardOp.Money, -10_000),
        new("CO03", CardOp.Step, -3),
        new("CO04", CardOp.Money, 10_000),
        new("CO05", CardOp.Money, 5_000),
        new("CO06", CardOp.Money, 5_000),
        new("CO07", CardOp.Money, 5_000),
        new("CO08", CardOp.Jail),
        new("CO09", CardOp.JailFree),
        new("CO10", CardOp.GoTo, Target: "SP1"),
        new("CO11", CardOp.Money, 20_000),
        new("CO12", CardOp.Money, 10_000),
        new("CO13", CardOp.Money, 10_000),
        new("CO14", CardOp.Money, 5_000),
        new("CO15", CardOp.FromEach, 1_000),
        new("CO16", CardOp.Money, -10_000),
    }.ToDictionary(c => c.Id);

    static List<Cell> Build()
    {
        var cells = new List<Cell>();
        void Add(string id, CellKind kind, int price = 0, int group = -1) => cells.Add(new Cell(cells.Count, id, kind, price, group));
        void Street(string id, int price, int group) => Add(id, CellKind.Street, price, group);

        Add("SP1", CellKind.Start);
        Street("RU08", 8_000, 0);
        Street("RU12", 9_000, 0);
        Add("CO", CellKind.DrawCo);
        Add("GA1", CellKind.Station, StationPrice);
        Street("RU09", 11_000, 1);
        Street("RU14", 11_000, 1);
        Street("RU15", 12_000, 1);
        Add("CH", CellKind.DrawCh);
        Add("CP1", CellKind.Utility, UtilityPrice);

        Add("SP3", CellKind.GoToJail);
        Street("RU11", 14_000, 2);
        Street("RU13", 14_000, 2);
        Street("RU22", 15_000, 2);
        Add("SP5", CellKind.Tax, 20_000);
        Add("CO", CellKind.DrawCo);
        Street("RU06", 17_000, 3);
        Street("RU10", 17_000, 3);
        Street("RU16", 18_000, 3);
        Add("GA2", CellKind.Station, StationPrice);

        Add("SP4", CellKind.Rest);
        Add("CH", CellKind.DrawCh);
        Street("RU05", 21_000, 4);
        Street("RU19", 21_000, 4);
        Street("RU20", 23_000, 4);
        Add("GA3", CellKind.Station, StationPrice);
        Street("RU04", 25_000, 5);
        Street("RU07", 25_000, 5);
        Street("RU21", 27_000, 5);
        Add("CP2", CellKind.Utility, UtilityPrice);

        Add("SP2", CellKind.Jail);
        Add("CO", CellKind.DrawCo);
        Street("RU01", 30_000, 6);
        Street("RU02", 30_000, 6);
        Street("RU03", 32_000, 6);
        Add("SP6", CellKind.Tax, 10_000);
        Add("GA4", CellKind.Station, StationPrice);
        Add("CH", CellKind.DrawCh);
        Street("RU18", 36_000, 7);
        Street("RU17", 42_000, 7);
        return cells;
    }
}
