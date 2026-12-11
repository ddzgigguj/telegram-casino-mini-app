import { useMutation } from "@tanstack/react-query";
import { Backpack, Send, RefreshCw } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useTelegram } from "@/components/TelegramProvider";
import { formatStars } from "@/lib/stars";
import { useInventory, useGiftInfo, refreshWallet, apiErrorText } from "@/lib/gifts";
import { GiftImage, Stars } from "@/components/shell/StarIcon";

export function InventoryPage({ onOpenWallet }: { onOpenWallet: () => void }) {
  const { hapticFeedback, showConfirm } = useTelegram();
  const { toast } = useToast();
  const { data: items = [], isLoading } = useInventory();
  const { data: info } = useGiftInfo();
  const total = items.reduce((s, i) => s + (i.status === "available" ? i.value : 0), 0);

  const sell = useMutation({
    mutationFn: async (id: string) => (await apiRequest("POST", `/api/gifts/${id}/sell`)).json(),
    onSuccess: (data: { price: number }) => {
      hapticFeedback("medium");
      toast({ title: "Продано", description: `+${formatStars(data.price)} ★` });
      refreshWallet();
    },
    onError: (error) => toast({ title: "Ошибка", description: apiErrorText(error), variant: "destructive" }),
  });

  const withdraw = useMutation({
    mutationFn: async (id: string) => (await apiRequest("POST", `/api/gifts/${id}/withdraw`)).json(),
    onSuccess: () => {
      hapticFeedback("heavy");
      toast({ title: "Подарок отправлен", description: "Он появится в вашем профиле Telegram." });
      refreshWallet();
    },
    onError: (error) => {
      toast({ title: "Не удалось вывести", description: apiErrorText(error), variant: "destructive" });
      refreshWallet();
    },
  });

  const refresh = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/gifts/refresh")).json(),
    onSuccess: (data: { added: number }) => {
      refreshWallet();
      toast({ title: data.added > 0 ? `Получено подарков: ${data.added}` : "Новых подарков нет" });
    },
  });

  const busy = sell.isPending || withdraw.isPending;

  return (
    <div className="px-3 pt-3 pb-28 space-y-3" data-testid="page-inventory">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-xl font-extrabold">Мои предметы</h1>
          <div className="text-xs text-muted-foreground flex items-center gap-1">Стоимость: <Stars value={total} className="text-xs" iconClass="w-3 h-3" /></div>
        </div>
        <button onClick={() => refresh.mutate()} disabled={refresh.isPending} className="h-9 px-3 rounded-lg panel-soft text-xs font-semibold flex items-center gap-1.5">
          <RefreshCw className={`w-3.5 h-3.5 ${refresh.isPending ? "animate-spin" : ""}`} /> Обновить
        </button>
      </div>

      <div className="panel p-3 flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#8a68ff]/20 flex items-center justify-center flex-shrink-0"><Send className="w-5 h-5 text-[#c9b8ff]" /></div>
        <div className="flex-1 text-xs text-muted-foreground">
          {info?.enabled && info.accountUsername ? (
            <>Отправьте NFT-подарок из Telegram на аккаунт <b className="text-foreground">@{info.accountUsername}</b> — он появится здесь.</>
          ) : (
            <>Пополнение NFT-подарками пока не подключено.</>
          )}
        </div>
        <button onClick={onOpenWallet} className="text-xs text-primary font-semibold">Как?</button>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-2 gap-2.5">{[0, 1, 2, 3].map((i) => <div key={i} className="panel h-48 animate-pulse" />)}</div>
      ) : items.length === 0 ? (
        <div className="panel p-8 text-center text-muted-foreground text-sm">
          <Backpack className="w-10 h-10 mx-auto mb-2 opacity-50" />
          Здесь будут ваши подарки
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          {items.map((i) => (
            <div key={i.id} className="panel p-2.5 flex flex-col items-center text-center bg-[radial-gradient(circle_at_50%_30%,rgba(138,104,255,.25),transparent_65%)]">
              <GiftImage src={i.imageUrl} alt={i.name} className="w-20 h-20" />
              <div className="text-sm font-semibold truncate w-full mt-1">{i.name}{i.number ? ` #${i.number}` : ""}</div>
              {i.model && <div className="text-[10px] text-muted-foreground truncate w-full">{i.model}</div>}
              {i.priced ? <Stars value={i.value} className="text-sm mt-0.5" /> : <span className="text-[11px] text-muted-foreground mt-0.5">цена не задана</span>}
              {i.status === "withdrawing" ? (
                <div className="text-[11px] text-amber-300 mt-2">Отправляется…</div>
              ) : (
                <div className="grid grid-cols-2 gap-1.5 w-full mt-2">
                  <button
                    disabled={busy || !i.priced}
                    onClick={async () => { if (await showConfirm(`Продать ${i.name} за ${formatStars(i.value)} ★?`)) sell.mutate(i.id); }}
                    className="h-8 rounded-lg gold-btn text-xs font-bold"
                  >
                    Продать
                  </button>
                  <button
                    disabled={busy || !(i.kind === "regular" ? info?.regularEnabled : info?.enabled)}
                    onClick={async () => { if (await showConfirm(`Вывести ${i.name} в ваш Telegram?`)) withdraw.mutate(i.id); }}
                    className="h-8 rounded-lg panel-soft text-xs font-semibold"
                  >
                    Вывести
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
