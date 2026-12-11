import { useMutation } from "@tanstack/react-query";
import { Copy, Gift, RefreshCw } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useGiftInfo, useGiftCollections, refreshWallet } from "@/lib/gifts";
import { GiftImage, Stars } from "@/components/shell/StarIcon";

/** How to deposit Telegram NFT gifts: send them to the house account, they land in "My items". */
export function GiftDepositCard() {
  const { toast } = useToast();
  const { data: info } = useGiftInfo();
  const { data: collections = [] } = useGiftCollections();

  const refresh = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/gifts/refresh")).json(),
    onSuccess: (data: { added: number }) => {
      refreshWallet();
      toast({ title: data.added > 0 ? `Получено подарков: ${data.added}` : "Новых подарков пока нет", description: data.added > 0 ? "Они в разделе «Предметы»" : "Проверьте ещё раз через минуту" });
    },
  });

  if (!info?.enabled || !info.accountUsername) {
    return (
      <div className="panel p-4 text-sm text-muted-foreground text-center">
        <Gift className="w-8 h-8 mx-auto mb-2 opacity-60" />
        Пополнение NFT-подарками скоро будет доступно.
      </div>
    );
  }

  const username = info.accountUsername;
  return (
    <div className="space-y-3">
      <div className="panel p-4 space-y-3">
        <div className="flex items-center gap-2 font-bold"><Gift className="w-5 h-5 text-primary" /> Пополнение NFT-подарками</div>
        <ol className="text-sm text-muted-foreground space-y-1.5 list-decimal pl-5">
          <li>Откройте свой профиль Telegram → «Подарки».</li>
          <li>Выберите уникальный (NFT) подарок → «Передать».</li>
          <li>Отправьте его аккаунту <b className="text-foreground">@{username}</b>.</li>
          <li>Подарок появится в «Предметах» в течение минуты. Его можно поставить в апгрейд, продать за звёзды или вывести обратно.</li>
        </ol>
        <div className="flex gap-2">
          <button
            onClick={() => { navigator.clipboard.writeText(`@${username}`); toast({ title: "Скопировано", description: `@${username}` }); }}
            className="flex-1 h-10 rounded-lg panel-soft text-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <Copy className="w-4 h-4" /> @{username}
          </button>
          <button onClick={() => refresh.mutate()} disabled={refresh.isPending} className="flex-1 h-10 rounded-lg gold-btn text-sm font-bold flex items-center justify-center gap-1.5">
            <RefreshCw className={`w-4 h-4 ${refresh.isPending ? "animate-spin" : ""}`} /> Я отправил
          </button>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Принимаются только коллекции из списка ниже. Подарки других коллекций зачисляются, но получают цену после проверки администратором.
        </p>
      </div>

      {collections.length > 0 && (
        <div className="panel p-3">
          <div className="text-sm font-semibold mb-2">Цены подарков</div>
          <div className="grid grid-cols-3 gap-2">
            {collections.map((c) => (
              <div key={c.id} className="rounded-xl bg-card/60 border border-border p-2 flex flex-col items-center">
                <GiftImage src={c.imageUrl} alt={c.name} className="w-12 h-12" />
                <span className="text-[11px] truncate w-full text-center mt-1">{c.name}</span>
                <Stars value={c.value} className="text-xs" iconClass="w-3 h-3" />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
