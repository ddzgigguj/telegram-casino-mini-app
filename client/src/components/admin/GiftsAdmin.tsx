import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { apiErrorText } from "@/lib/gifts";
import { GiftImage } from "@/components/shell/StarIcon";

interface AdminCollection {
  id: string;
  name: string;
  priceStars: number;
  imageUrl: string | null;
  isActive: boolean;
  priceAuto: boolean;
  marketFloorUsd: number | null;
  kind: "nft" | "regular";
  houseStock: number;
  inPlayerInventories: number;
}

interface AdminCaseItem {
  kind: "stars" | "gift";
  starsAmount: number | null;
  collectionId: string | null;
  weight: number;
}

interface AdminCase {
  id: string;
  name: string;
  priceStars: number;
  imageUrl: string | null;
  isActive: boolean;
  sortOrder: number;
  categoryId: string | null;
  items: AdminCaseItem[];
  rtp: number | null;
}

const COLLECTIONS_KEY = ["/api/admin/gifts/collections"];
const CASES_KEY = ["/api/admin/cases"];
const CATEGORIES_KEY = ["/api/admin/case-categories"];
interface AdminCategory { id: string; name: string; sortOrder: number }

function invalidateAll() {
  queryClient.invalidateQueries({ queryKey: COLLECTIONS_KEY });
  queryClient.invalidateQueries({ queryKey: CASES_KEY });
  queryClient.invalidateQueries({ queryKey: ["/api/gifts/collections"] });
  queryClient.invalidateQueries({ queryKey: ["/api/cases"] });
}

/** Admin: business account status, gift collection prices, cases editor. */
export function GiftsAdmin() {
  return (
    <div className="space-y-4">
      <ConnectionCard />
      <MarketCard />
      <RtpCard />
      <CollectionsCard />
      <CasesCard />
    </div>
  );
}

function ConnectionCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ connected: boolean; accountUsername: string | null }>({ queryKey: ["/api/admin/gifts/status"] });
  const sync = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/admin/gifts/sync")).json(),
    onSuccess: (r: { added: number }) => { invalidateAll(); toast({ title: `Синхронизировано, новых: ${r.added}` }); },
    onError: (e) => toast({ title: "Ошибка", description: apiErrorText(e), variant: "destructive" }),
  });
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Аккаунт для NFT-подарков</CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm">
        {data?.connected ? (
          <p>Подключён: <b>@{data.accountUsername ?? "?"}</b>. Игроки отправляют подарки на этот аккаунт.</p>
        ) : (
          <p className="text-muted-foreground">
            Не подключён. На аккаунте с Telegram Premium (админ из ADMIN_TELEGRAM_IDS): Настройки → Telegram для бизнеса → Чат-боты →
            добавьте этого бота и разрешите управление подарками и звёздами. Подключение сохранится автоматически.
          </p>
        )}
        <Button size="sm" variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending}>
          <RefreshCw className={`w-4 h-4 mr-1 ${sync.isPending ? "animate-spin" : ""}`} /> Синхронизировать подарки
        </Button>
      </CardContent>
    </Card>
  );
}

interface MarketSettings { auto: boolean; starUsd: number; markupPercent: number; syncedAt: string | null; dataDate: string | null }

/** Market prices: every collection with an English name, picture and a daily price from the market. */
function MarketCard() {
  const { toast } = useToast();
  const { data } = useQuery<MarketSettings>({ queryKey: ["/api/admin/gifts/market"] });
  const [form, setForm] = useState<{ auto: boolean; starUsd: string; markup: string } | null>(null);
  const f = form ?? (data ? { auto: data.auto, starUsd: String(data.starUsd), markup: String(data.markupPercent) } : null);

  const sync = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/admin/gifts/market/sync")).json(),
    onSuccess: (r: { added: number; priced: number; renamed: number; total: number; dataDate: string }) => {
      invalidateAll();
      queryClient.invalidateQueries({ queryKey: ["/api/admin/gifts/market"] });
      toast({ title: `Цены обновлены: ${r.total} коллекций`, description: `Новых ${r.added}, цен обновлено ${r.priced}, данные рынка от ${r.dataDate}` });
    },
    onError: (e) => toast({ title: "Ошибка", description: apiErrorText(e), variant: "destructive" }),
  });
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/admin/gifts/market", {
      auto: f!.auto, starUsd: Number(f!.starUsd), markupPercent: Number(f!.markup) || 0,
    })).json(),
    onSuccess: (r: { repriced: number }) => {
      setForm(null);
      invalidateAll();
      queryClient.invalidateQueries({ queryKey: ["/api/admin/gifts/market"] });
      toast({ title: "Сохранено", description: `Пересчитано цен: ${r.repriced}` });
    },
    onError: (e) => toast({ title: "Ошибка", description: apiErrorText(e), variant: "destructive" }),
  });

  if (!f) return null;
  const starUsd = Number(f.starUsd) || 0;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Цены NFT по рынку</CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-xs text-muted-foreground">
          Все коллекции Telegram-подарков загружаются сами: английское название, картинка и минимальная цена на рынке Fragment.
          Цены обновляются автоматически раз в день. Новые коллекции появляются выключенными — включите нужные ниже.
        </p>
        <div className="flex items-center gap-2"><Switch checked={f.auto} onCheckedChange={(v) => setForm({ ...f, auto: v })} /> Обновлять цены автоматически</div>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] text-muted-foreground">Цена 1 ★ в $
            <Input className="h-8 text-xs mt-0.5" type="number" step="0.001" value={f.starUsd} onChange={(e) => setForm({ ...f, starUsd: e.target.value })} data-testid="input-star-usd" />
          </label>
          <label className="text-[11px] text-muted-foreground">Наценка, %
            <Input className="h-8 text-xs mt-0.5" type="number" value={f.markup} onChange={(e) => setForm({ ...f, markup: e.target.value })} data-testid="input-markup" />
          </label>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Пример: NFT за $10 на рынке = {starUsd > 0 ? Math.round((10 / starUsd) * (1 + (Number(f.markup) || 0) / 100)) : "—"} ★.
          {data?.syncedAt ? ` Последнее обновление: ${new Date(data.syncedAt).toLocaleString("ru-RU")}, данные рынка от ${data.dataDate}.` : " Ещё не обновлялось."}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Button size="sm" variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending} data-testid="button-market-sync">
            <RefreshCw className={`w-4 h-4 mr-1 ${sync.isPending ? "animate-spin" : ""}`} /> {sync.isPending ? "Загружаем…" : "Обновить сейчас"}
          </Button>
          <Button size="sm" onClick={() => save.mutate()} disabled={!form || save.isPending || !(starUsd > 0)}>
            <Save className="w-4 h-4 mr-1" /> Сохранить
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

interface StatsRow { bets: number; staked: number; paid: number }
type Stats = Record<"day" | "week" | "month" | "all", Partial<Record<"case" | "upgrade", StatsRow>>>;

/** Upgrade odds (shown to players exactly as set) and the real results of cases and upgrades. */
function RtpCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ upgradeRtpPercent: number; upgradeMaxChancePercent: number }>({ queryKey: ["/api/admin/gifts/rtp"] });
  const { data: stats } = useQuery<Stats>({ queryKey: ["/api/admin/gifts/stats"] });
  const [form, setForm] = useState<{ rtp: string; max: string } | null>(null);
  const f = form ?? (data ? { rtp: String(data.upgradeRtpPercent), max: String(data.upgradeMaxChancePercent) } : null);
  const [period, setPeriod] = useState<keyof Stats>("week");
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/admin/gifts/rtp", { upgradeRtpPercent: Number(f!.rtp), upgradeMaxChancePercent: Number(f!.max) })).json(),
    onSuccess: () => {
      setForm(null);
      queryClient.invalidateQueries({ queryKey: ["/api/admin/gifts/rtp"] });
      queryClient.invalidateQueries({ queryKey: ["/api/gifts/info"] });
      toast({ title: "Сохранено", description: "Игроки сразу видят новые шансы апгрейда" });
    },
    onError: (e) => toast({ title: "Ошибка", description: apiErrorText(e), variant: "destructive" }),
  });
  if (!f) return null;
  const rtp = Number(f.rtp), max = Number(f.max);
  const valid = rtp >= 10 && rtp <= 99.5 && max >= 5 && max <= 95;
  const row = (label: string, r?: StatsRow) => {
    const real = r && r.staked > 0 ? (r.paid / r.staked) * 100 : null;
    const profit = r ? r.staked - r.paid : 0;
    return (
      <div className="grid grid-cols-4 gap-1 text-[11px] py-1 border-b border-border last:border-0">
        <span className="font-semibold">{label}</span>
        <span className="text-right tabular-nums">{r ? r.staked.toLocaleString("ru-RU") : 0} ★</span>
        <span className="text-right tabular-nums">{real === null ? "—" : `${real.toFixed(1)}%`}</span>
        <span className={`text-right tabular-nums ${profit >= 0 ? "text-emerald-400" : "text-red-400"}`}>{profit >= 0 ? "+" : ""}{Math.round(profit).toLocaleString("ru-RU")} ★</span>
      </div>
    );
  };
  const s = stats?.[period];
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">RTP и доход</CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-xs text-muted-foreground">
          RTP — какая доля ставок в среднем возвращается игрокам. Остальное — доход проекта. Игроки видят ровно тот шанс, который работает на самом деле.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] text-muted-foreground">RTP апгрейда, %
            <Input className="h-8 text-xs mt-0.5" type="number" step="0.5" value={f.rtp} onChange={(e) => setForm({ ...f, rtp: e.target.value })} data-testid="input-upgrade-rtp" />
          </label>
          <label className="text-[11px] text-muted-foreground">Макс. шанс апгрейда, %
            <Input className="h-8 text-xs mt-0.5" type="number" value={f.max} onChange={(e) => setForm({ ...f, max: e.target.value })} data-testid="input-upgrade-max" />
          </label>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {valid ? <>Пример: ставка 300 ★ на подарок за 450 ★ → шанс {Math.min(max, (300 / 450) * rtp).toFixed(1)}%. Доход проекта ≈ {(100 - rtp).toFixed(1)}% от ставок.</> : "RTP 10–99.5%, макс. шанс 5–95%."}
          {" "}RTP кейсов настраивается в редакторе каждого кейса.
        </p>
        <Button size="sm" className="w-full" disabled={!form || !valid || save.isPending} onClick={() => save.mutate()} data-testid="button-save-rtp">
          <Save className="w-4 h-4 mr-1" /> Сохранить
        </Button>
        <div className="pt-1">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-semibold">Фактические результаты</span>
            <div className="flex gap-1">
              {([["day", "День"], ["week", "Неделя"], ["month", "Месяц"], ["all", "Всё"]] as const).map(([k, l]) => (
                <button key={k} onClick={() => setPeriod(k)} className={`text-[10px] px-1.5 py-0.5 rounded ${period === k ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>{l}</button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-4 gap-1 text-[10px] text-muted-foreground pb-1 border-b border-border">
            <span>Игра</span><span className="text-right">Поставлено</span><span className="text-right">RTP факт</span><span className="text-right">Доход</span>
          </div>
          {row("Кейсы", s?.case)}
          {row("Апгрейд", s?.upgrade)}
          <p className="text-[10px] text-muted-foreground mt-1">Фактический RTP колеблется вокруг настроенного и выравнивается с ростом числа игр.</p>
        </div>
      </CardContent>
    </Card>
  );
}

function CollectionsCard() {
  const { toast } = useToast();
  const { data: rows = [] } = useQuery<AdminCollection[]>({ queryKey: COLLECTIONS_KEY });
  const [drafts, setDrafts] = useState<Record<string, { price: string; image: string; active: boolean; auto: boolean }>>({});
  const [query, setQuery] = useState("");
  const [onlyActive, setOnlyActive] = useState(false);
  const [kind, setKind] = useState<"all" | "nft" | "regular">("all");
  const [limit, setLimit] = useState(30);
  const emptyNew = { name: "", price: "", image: "" };
  const [draftNew, setDraftNew] = useState(emptyNew);

  const save = useMutation({
    mutationFn: async (body: { id?: string; name: string; priceStars: number; imageUrl: string | null; isActive: boolean; priceAuto?: boolean }) =>
      (await apiRequest("POST", "/api/admin/gifts/collections", body)).json(),
    onSuccess: (_row, body) => {
      invalidateAll();
      if (body.id) {
        const id = body.id;
        setDrafts(({ [id]: _saved, ...rest }) => rest);
        toast({ title: "Сохранено" });
      } else {
        // The form is cleared only after the server accepted the NFT, so the next one can be typed right away
        setDraftNew(emptyNew);
        toast({ title: `NFT «${body.name}» добавлен` });
      }
    },
    onError: (e) => toast({ title: "Не получилось", description: apiErrorText(e), variant: "destructive" }),
  });

  const bulk = useMutation({
    mutationFn: async (active: boolean) => (await apiRequest("POST", "/api/admin/gifts/collections/bulk-active", { active })).json(),
    onSuccess: (r: { changed: number }, active) => {
      setDrafts({});
      invalidateAll();
      toast({ title: active ? `Включено NFT: ${r.changed}` : `Выключено NFT: ${r.changed}` });
    },
    onError: (e) => toast({ title: "Ошибка", description: apiErrorText(e), variant: "destructive" }),
  });
  const activeCount = rows.filter((c) => c.isActive).length;
  const canEnable = rows.filter((c) => !c.isActive && c.priceStars > 0).length;

  const addNew = () => {
    const name = draftNew.name.trim();
    if (!name || save.isPending) return;
    const priceStars = Math.max(0, Number(draftNew.price) || 0);
    save.mutate({ name, priceStars, imageUrl: draftNew.image.trim() || null, isActive: priceStars > 0, priceAuto: false });
  };

  const draftOf = (c: AdminCollection) => drafts[c.id] ?? { price: String(c.priceStars), image: c.imageUrl ?? "", active: c.isActive, auto: c.priceAuto };
  const setDraft = (c: AdminCollection, patch: Partial<{ price: string; image: string; active: boolean; auto: boolean }>) =>
    setDrafts((d) => ({ ...d, [c.id]: { ...draftOf(c), ...patch } }));

  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Коллекции и цены (★)</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Подарок участвует в апгрейде и кейсах, только если коллекция включена и у неё есть цена.
          «Авто» — цена следует за рынком; выключите, чтобы задать свою. «Склад» — NFT, которые можно выдать при выводе.
          Обычные подарки (мишка, роза, сердце…) при выводе бот покупает в Telegram за звёзды со своего баланса — держите на боте запас звёзд.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Button
            size="sm" disabled={bulk.isPending || canEnable === 0}
            onClick={() => { if (window.confirm(`Включить все NFT с ценой (${canEnable} шт.)? Они сразу появятся в апгрейде и смогут выпадать из кейсов.`)) bulk.mutate(true); }}
            data-testid="button-enable-all-nft"
          >
            Включить все{canEnable ? ` (${canEnable})` : ""}
          </Button>
          <Button
            size="sm" variant="outline" disabled={bulk.isPending || activeCount === 0}
            onClick={() => { if (window.confirm(`Выключить все включённые NFT (${activeCount} шт.)?`)) bulk.mutate(false); }}
            data-testid="button-disable-all-nft"
          >
            Выключить все{activeCount ? ` (${activeCount})` : ""}
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {([["all", "Все"], ["nft", "NFT"], ["regular", "Обычные"]] as const).map(([k, label]) => (
            <Button key={k} size="sm" variant={kind === k ? "default" : "outline"} className="h-7 text-xs" onClick={() => { setKind(k); setLimit(30); }} data-testid={`filter-kind-${k}`}>
              {label} ({k === "all" ? rows.length : rows.filter((c) => (c.kind ?? "nft") === k).length})
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Input className="h-8 text-xs" placeholder={`Поиск среди ${rows.length} коллекций`} value={query} onChange={(e) => { setQuery(e.target.value); setLimit(30); }} data-testid="input-nft-search" />
          <label className="flex items-center gap-1 text-[11px] whitespace-nowrap"><Switch checked={onlyActive} onCheckedChange={setOnlyActive} /> Включённые</label>
        </div>
        {(() => {
          const q = query.trim().toLowerCase();
          const list = rows
            .filter((c) => (kind === "all" || (c.kind ?? "nft") === kind) && (!onlyActive || c.isActive) && (!q || c.name.toLowerCase().includes(q) || c.id.includes(q)))
            .sort((a, b) => Number(b.isActive) - Number(a.isActive) || b.priceStars - a.priceStars);
          return (
            <>
              {list.slice(0, limit).map((c) => {
          const d = draftOf(c);
          return (
            <div key={c.id} className="flex items-center gap-2 border-b border-border pb-2">
              <GiftImage src={d.image || c.imageUrl} alt={c.name} className="w-10 h-10" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold truncate">{c.name}</div>
                <div className="text-[10px] text-muted-foreground">
                  {c.marketFloorUsd ? `рынок $${c.marketFloorUsd.toLocaleString("en-US")} · ` : ""}{c.kind === "regular" ? "обычный подарок" : `склад ${c.houseStock}`} · у игроков {c.inPlayerInventories}
                </div>
                {c.marketFloorUsd ? (
                  <label className="flex items-center gap-1 text-[10px] text-muted-foreground mt-1"><Switch className="scale-75 -ml-1" checked={d.auto} onCheckedChange={(v) => setDraft(c, { auto: v })} /> Авто-цена</label>
                ) : null}
              </div>
              <Input className="h-8 w-20 text-xs" type="number" value={d.price} disabled={d.auto && !!c.marketFloorUsd} onChange={(e) => setDraft(c, { price: e.target.value })} />
              <Switch checked={d.active} onCheckedChange={(v) => setDraft(c, { active: v })} data-testid={`switch-nft-${c.id}`} />
              <Button
                size="icon" variant="outline" className="h-8 w-8"
                disabled={save.isPending || !drafts[c.id]}
                onClick={() => save.mutate({ id: c.id, name: c.name, priceStars: Number(d.price) || 0, imageUrl: d.image.trim() || null, isActive: d.active, priceAuto: d.auto })}
              >
                <Save className="w-4 h-4" />
              </Button>
            </div>
          );
        })}
              {list.length > limit && (
                <Button size="sm" variant="outline" className="w-full" onClick={() => setLimit((n) => n + 50)}>Показать ещё ({list.length - limit})</Button>
              )}
              {list.length === 0 && <p className="text-xs text-muted-foreground text-center py-2">Ничего не найдено</p>}
            </>
          );
        })()}
        <form className="rounded-xl border border-primary/30 p-3 space-y-2" onSubmit={(e) => { e.preventDefault(); addNew(); }}>
          <div className="text-sm font-semibold">Добавить NFT</div>
          <Input placeholder="Название, например Plush Pepe" maxLength={64} value={draftNew.name} onChange={(e) => setDraftNew({ ...draftNew, name: e.target.value })} data-testid="input-new-nft" />
          <div className="flex gap-2">
            <Input className="w-28" type="number" min={0} placeholder="Цена ★" value={draftNew.price} onChange={(e) => setDraftNew({ ...draftNew, price: e.target.value })} data-testid="input-new-nft-price" />
            <Input placeholder="URL картинки (необязательно)" value={draftNew.image} onChange={(e) => setDraftNew({ ...draftNew, image: e.target.value })} />
          </div>
          <Button type="submit" className="w-full" disabled={!draftNew.name.trim() || save.isPending} data-testid="button-add-nft">
            <Plus className="w-4 h-4 mr-1" /> {save.isPending ? "Добавляем…" : "Добавить NFT"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

const emptyCase = (): Omit<AdminCase, "id" | "rtp"> & { id: string | null } => ({
  id: null, name: "", priceStars: 100, imageUrl: null, isActive: true, sortOrder: 0, categoryId: null,
  items: [{ kind: "stars", starsAmount: 50, collectionId: null, weight: 100 }],
});

/** Weights are stored as they are; in the editor they are shown as chances that add up to 100%. */
const round3 = (n: number) => Math.round(n * 1000) / 1000;
/**
 * Re-weights the drops so the expected return is targetRtp% of the price: cheap drops get likelier,
 * expensive ones rarer (p_i ~ p_i * e^(-t * value_i / price), t found by bisection). The new chances are
 * the real ones players see. Returns null if the target is out of reach (outside the cheapest..dearest drop).
 */
function fitToRtp(items: AdminCaseItem[], values: number[], price: number, targetRtp: number): AdminCaseItem[] | null {
  const want = (targetRtp / 100) * price;
  const live = values.map((v, i) => (v > 0 && items[i].weight > 0 ? 1 : 0));
  if (!live.some(Boolean) || !(price > 0)) return null;
  const lo = Math.min(...values.filter((_, i) => live[i]));
  const hi = Math.max(...values.filter((_, i) => live[i]));
  if (want <= lo || want >= hi) return null;
  const base = items.map((it, i) => (live[i] ? it.weight : 0));
  const ev = (t: number) => {
    const w = base.map((b, i) => b * Math.exp(-t * values[i] / price));
    const sum = w.reduce((a, b) => a + b, 0);
    return { w, sum, ev: w.reduce((a, x, i) => a + x * values[i], 0) / sum };
  };
  let a = -50, b = 50;
  for (let k = 0; k < 200; k++) { const m = (a + b) / 2; if (ev(m).ev > want) a = m; else b = m; }
  const { w, sum } = ev((a + b) / 2);
  const pct = w.map((x) => Math.max(0.001, round3((x / sum) * 100)));
  const drift = round3(100 - pct.reduce((s, x) => s + x, 0));
  const big = pct.indexOf(Math.max(...pct));
  pct[big] = round3(pct[big] + drift);
  return items.map((it, i) => ({ ...it, weight: live[i] ? pct[i] : it.weight }));
}

function toPercents(items: AdminCaseItem[]): AdminCaseItem[] {
  const total = items.reduce((s, i) => s + (i.weight || 0), 0);
  return items.map((i) => ({ ...i, weight: total > 0 ? round3((i.weight / total) * 100) : 0 }));
}

function CasesCard() {
  const { toast } = useToast();
  const { data: cases = [] } = useQuery<AdminCase[]>({ queryKey: CASES_KEY });
  const { data: collections = [] } = useQuery<AdminCollection[]>({ queryKey: COLLECTIONS_KEY });
  const [edit, setEdit] = useState<ReturnType<typeof emptyCase> | null>(null);
  const [targetRtp, setTargetRtp] = useState("90");
  const { data: categories = [] } = useQuery<AdminCategory[]>({ queryKey: CATEGORIES_KEY });

  const save = useMutation({
    mutationFn: async (c: ReturnType<typeof emptyCase>) => {
      const body = { name: c.name, priceStars: c.priceStars, imageUrl: c.imageUrl || null, isActive: c.isActive, sortOrder: c.sortOrder, categoryId: c.categoryId || null, items: c.items };
      return (await apiRequest(c.id ? "PUT" : "POST", c.id ? `/api/admin/cases/${c.id}` : "/api/admin/cases", body)).json();
    },
    onSuccess: () => { invalidateAll(); setEdit(null); toast({ title: "Кейс сохранён" }); },
    onError: (e) => toast({ title: "Ошибка", description: apiErrorText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `/api/admin/cases/${id}`)).json(),
    onSuccess: () => invalidateAll(),
  });

  // Expected return of the case being edited, from the current prices
  const priceOf = (i: AdminCaseItem) => i.kind === "stars" ? (i.starsAmount ?? 0) : (collections.find((c) => c.id === i.collectionId && c.isActive)?.priceStars ?? 0);
  const editRtp = edit ? (() => {
    const total = edit.items.reduce((s, i) => s + (i.weight || 0), 0);
    const ev = total > 0 ? edit.items.reduce((s, i) => s + priceOf(i) * (i.weight || 0) / total, 0) : 0;
    return edit.priceStars > 0 ? (ev / edit.priceStars) * 100 : 0;
  })() : 0;

  const setItem = (idx: number, patch: Partial<AdminCaseItem>) =>
    setEdit((e) => e && { ...e, items: e.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)) });

  return (
    <Card>
      <CardHeader className="pb-2 flex flex-row items-center justify-between">
        <CardTitle className="text-base">Кейсы</CardTitle>
        <Button size="sm" onClick={() => setEdit(emptyCase())}><Plus className="w-4 h-4 mr-1" /> Новый</Button>
      </CardHeader>
      <CardContent className="space-y-2">
        <CategoriesEditor categories={categories} />
        {[...categories.map((cat) => ({ id: cat.id as string | null, name: cat.name })), { id: null, name: "Без категории" }].map((group) => {
          const list = cases.filter((c) => (c.categoryId && categories.some((x) => x.id === c.categoryId) ? c.categoryId : null) === group.id);
          if (list.length === 0) return null;
          return (
            <div key={group.id ?? "none"} className="space-y-2">
              <div className="text-[11px] uppercase tracking-wide text-primary font-semibold pt-1">{group.name}</div>
        {list.map((c) => (
          <div key={c.id} className="flex items-center gap-2 border-b border-border pb-2">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold truncate">{c.name} {!c.isActive && <Badge variant="secondary">выкл</Badge>}</div>
              <div className="text-[11px] text-muted-foreground">{c.priceStars} ★ · дропов {c.items.length} · RTP {c.rtp ?? "—"}%</div>
            </div>
            <Button size="sm" variant="outline" onClick={() => setEdit({ ...c, items: toPercents(c.items) })}>Изменить</Button>
            <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => remove.mutate(c.id)}><Trash2 className="w-4 h-4" /></Button>
          </div>
        ))}
            </div>
          );
        })}

        {edit && (
          <div className="rounded-lg border border-primary/40 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-sm">{edit.id ? "Редактирование" : "Новый кейс"}</span>
              <button onClick={() => setEdit(null)}><X className="w-4 h-4" /></button>
            </div>
            <Input placeholder="Название" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <Input type="number" placeholder="Цена ★" value={edit.priceStars} onChange={(e) => setEdit({ ...edit, priceStars: Number(e.target.value) })} />
              <Input type="number" placeholder="Порядок" value={edit.sortOrder} onChange={(e) => setEdit({ ...edit, sortOrder: Number(e.target.value) })} />
            </div>
            <Input placeholder="URL картинки (необязательно)" value={edit.imageUrl ?? ""} onChange={(e) => setEdit({ ...edit, imageUrl: e.target.value })} />
            <label className="block text-[11px] text-muted-foreground">Категория
              <select
                className="mt-0.5 h-9 w-full rounded-md bg-background border border-border text-sm px-2"
                value={edit.categoryId ?? ""}
                onChange={(e) => setEdit({ ...edit, categoryId: e.target.value || null })}
                data-testid="select-case-category"
              >
                <option value="">Без категории</option>
                {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
              </select>
            </label>
            <div className="flex items-center gap-2 text-sm"><Switch checked={edit.isActive} onCheckedChange={(v) => setEdit({ ...edit, isActive: v })} /> Активен</div>

            <div className="text-xs text-muted-foreground">Дропы: звёзды или подарки. Укажите шанс выпадения каждого в процентах, сумма должна быть 100%.</div>
            {edit.items.map((it, idx) => {
              const col = it.kind === "gift" ? collections.find((c) => c.id === it.collectionId) : undefined;
              const willDrop = it.kind === "stars" || (!!col && col.isActive && col.priceStars > 0);
              return (
                <div key={idx} className={`rounded-md border p-1.5 space-y-1 ${willDrop ? "border-border" : "border-amber-500/60"}`}>
                  <div className="flex items-center gap-1.5">
                    <div className="w-8 h-8 shrink-0 rounded bg-muted flex items-center justify-center overflow-hidden">
                      {it.kind === "stars" ? <span className="text-yellow-400">★</span> : <GiftImage src={col?.imageUrl ?? null} alt={col?.name ?? "NFT"} className="w-8 h-8" />}
                    </div>
                    {it.kind === "stars" ? (
                      <Input className="h-8 flex-1 text-xs" type="number" placeholder="Сколько ★" value={it.starsAmount ?? ""} onChange={(e) => setItem(idx, { starsAmount: Number(e.target.value) })} />
                    ) : (
                      <select
                        className="h-8 flex-1 min-w-0 rounded-md bg-background border border-border text-xs px-1"
                        value={it.collectionId ?? ""}
                        onChange={(e) => setItem(idx, { collectionId: e.target.value || null })}
                        data-testid={`select-case-nft-${idx}`}
                      >
                        <option value="">— выберите подарок —</option>
                        {collections.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.priceStars > 0 ? `${c.priceStars}★` : "без цены"}{c.isActive ? "" : " · выкл"}</option>)}
                      </select>
                    )}
                    <div className="flex items-center h-8 w-[74px] rounded-md border border-border bg-background px-1.5">
                      <input
                        className="w-full bg-transparent text-xs outline-none tabular-nums" type="number" step="0.01" min={0} max={100}
                        placeholder="шанс" value={Number.isFinite(it.weight) ? it.weight : ""}
                        onChange={(e) => setItem(idx, { weight: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
                        data-testid={`input-case-chance-${idx}`}
                      />
                      <span className="text-[11px] text-muted-foreground">%</span>
                    </div>
                    <button onClick={() => setEdit({ ...edit, items: edit.items.filter((_, i) => i !== idx) })}><Trash2 className="w-3.5 h-3.5 text-muted-foreground" /></button>
                  </div>
                  {!willDrop && (
                    <div className="text-[10px] text-amber-400">
                      {!col ? "Выберите NFT." : "Это NFT не выпадет: включите его и задайте цену в разделе «NFT-подарки» выше."}
                    </div>
                  )}
                  {col && willDrop && (
                    <div className="text-[10px] text-muted-foreground">Цена {col.priceStars}★ · на складе {col.houseStock} шт. (выигрыш попадает в инвентарь игрока)</div>
                  )}
                </div>
              );
            })}
            <div className="grid grid-cols-2 gap-2">
              <Button size="sm" variant="outline" onClick={() => setEdit({ ...edit, items: [...edit.items, { kind: "stars", starsAmount: 10, collectionId: null, weight: 0 }] })} data-testid="button-case-add-stars">
                <Plus className="w-4 h-4 mr-1" /> Звёзды
              </Button>
              <Button size="sm" variant="outline" onClick={() => setEdit({ ...edit, items: [...edit.items, { kind: "gift", starsAmount: null, collectionId: collections.find((c) => c.isActive && c.priceStars > 0)?.id ?? null, weight: 0 }] })} data-testid="button-case-add-nft">
                <Plus className="w-4 h-4 mr-1" /> Подарок
              </Button>
            </div>
            {(() => {
              const sum = round3(edit.items.reduce((s, i) => s + (i.weight || 0), 0));
              const ok = Math.abs(sum - 100) < 0.01;
              const zero = edit.items.some((i) => !(i.weight > 0));
              return (
                <>
                {zero && <div className="text-[11px] text-amber-300">У каждого дропа шанс должен быть больше 0%.</div>}
                <div className={`flex items-center justify-between gap-2 text-xs rounded-md px-2 py-1.5 ${ok ? "bg-emerald-500/10 text-emerald-300" : "bg-amber-500/10 text-amber-300"}`}>
                  <span>Сумма шансов: <b>{sum}%</b>{ok ? "" : sum > 100 ? ` — лишние ${round3(sum - 100)}%` : ` — не хватает ${round3(100 - sum)}%`}</span>
                  {!ok && sum > 0 && (
                    <button className="underline whitespace-nowrap" onClick={() => setEdit({ ...edit, items: toPercents(edit.items) })} data-testid="button-case-normalize">
                      Привести к 100%
                    </button>
                  )}
                </div>
                </>
              );
            })()}
            <div className={`text-xs ${editRtp > 100 ? "text-red-400" : "text-muted-foreground"}`}>
              Ожидаемый возврат игроку (RTP): <b>{editRtp.toFixed(1)}%</b>{editRtp > 100 ? " — кейс убыточен для проекта" : ` · доход проекта ≈ ${(100 - editRtp).toFixed(1)}% с открытия`}
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-muted-foreground whitespace-nowrap">Нужный RTP</span>
              <div className="flex items-center h-8 w-20 rounded-md border border-border bg-background px-1.5">
                <input className="w-full bg-transparent text-xs outline-none" type="number" step="0.5" value={targetRtp} onChange={(e) => setTargetRtp(e.target.value)} data-testid="input-case-target-rtp" />
                <span className="text-[11px] text-muted-foreground">%</span>
              </div>
              <Button
                size="sm" variant="outline" className="h-8 flex-1"
                onClick={() => {
                  const fitted = fitToRtp(edit.items, edit.items.map(priceOf), edit.priceStars, Number(targetRtp));
                  if (!fitted) {
                    toast({ title: "Такой RTP недостижим", description: "Нужный возврат должен быть между самым дешёвым и самым дорогим дропом. Добавьте дропы дешевле или дороже.", variant: "destructive" });
                    return;
                  }
                  setEdit({ ...edit, items: fitted });
                }}
                data-testid="button-case-fit-rtp"
              >
                Подогнать шансы
              </Button>
            </div>
            <p className="text-[10px] text-muted-foreground">Шансы пересчитаются: дешёвые дропы станут чаще, дорогие — реже. Игроки видят эти же шансы в кейсе.</p>
            <Button className="w-full" disabled={!edit.name.trim() || !(edit.priceStars > 0) || edit.items.length === 0 || edit.items.some((i) => i.kind === "gift" && !i.collectionId) || edit.items.some((i) => !(i.weight > 0)) || Math.abs(edit.items.reduce((s, i) => s + (i.weight || 0), 0) - 100) >= 0.01 || save.isPending} onClick={() => save.mutate(edit)}>
              Сохранить
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Named sections of the cases page; their order is the order on the page. */
function CategoriesEditor({ categories }: { categories: AdminCategory[] }) {
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<Record<string, { name: string; sortOrder: string }>>({});
  const [newName, setNewName] = useState("");
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: CATEGORIES_KEY });
    queryClient.invalidateQueries({ queryKey: CASES_KEY });
    queryClient.invalidateQueries({ queryKey: ["/api/cases"] });
  };
  const save = useMutation({
    mutationFn: async (c: { id?: string; name: string; sortOrder: number }) =>
      (await apiRequest(c.id ? "PUT" : "POST", c.id ? `/api/admin/case-categories/${c.id}` : "/api/admin/case-categories", { name: c.name, sortOrder: c.sortOrder })).json(),
    onSuccess: (_r, c) => {
      refresh();
      const id = c.id;
      if (id) setDrafts((all) => { const next = { ...all }; delete next[id]; return next; }); else setNewName("");
      toast({ title: "Категория сохранена" });
    },
    onError: (e) => toast({ title: "Ошибка", description: apiErrorText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `/api/admin/case-categories/${id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Категория удалена", description: "Её кейсы перенесены в «Без категории»" }); },
  });
  return (
    <div className="rounded-lg border border-border p-2 space-y-1.5">
      <div className="text-xs font-semibold">Категории</div>
      <p className="text-[10px] text-muted-foreground">Кейсы на странице группируются по категориям. Порядок — число: меньше = выше.</p>
      {categories.map((cat) => {
        const d = drafts[cat.id] ?? { name: cat.name, sortOrder: String(cat.sortOrder) };
        return (
          <div key={cat.id} className="flex items-center gap-1.5">
            <Input className="h-8 text-xs flex-1" value={d.name} onChange={(e) => setDrafts({ ...drafts, [cat.id]: { ...d, name: e.target.value } })} />
            <Input className="h-8 text-xs w-14" type="number" value={d.sortOrder} onChange={(e) => setDrafts({ ...drafts, [cat.id]: { ...d, sortOrder: e.target.value } })} />
            <Button size="icon" variant="outline" className="h-8 w-8" disabled={!drafts[cat.id] || !d.name.trim() || save.isPending}
              onClick={() => save.mutate({ id: cat.id, name: d.name.trim(), sortOrder: Number(d.sortOrder) || 0 })}><Save className="w-4 h-4" /></Button>
            <Button size="icon" variant="outline" className="h-8 w-8"
              onClick={() => { if (window.confirm(`Удалить категорию «${cat.name}»? Кейсы останутся без категории.`)) remove.mutate(cat.id); }}><Trash2 className="w-4 h-4" /></Button>
          </div>
        );
      })}
      <div className="flex items-center gap-1.5">
        <Input className="h-8 text-xs flex-1" placeholder="Новая категория, например «Дешёвые»" value={newName} onChange={(e) => setNewName(e.target.value)} data-testid="input-new-category" />
        <Button size="sm" className="h-8" disabled={!newName.trim() || save.isPending}
          onClick={() => save.mutate({ name: newName.trim(), sortOrder: (categories.at(-1)?.sortOrder ?? 0) + 1 })} data-testid="button-add-category">
          <Plus className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}
