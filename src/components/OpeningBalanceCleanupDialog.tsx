import React, { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AlertCircle, ArrowRight, CheckCircle2, Sparkles, Trash2 } from 'lucide-react';
import { format, parseISO, addMonths } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { toast } from 'sonner';
import { getMonthKey, OpeningBalanceEntry, useAppStore } from '../lib/store';
import { Transaction } from '../types';

export function isLegacyOpeningBalanceTransaction(t: { description?: string; observation?: string }): boolean {
  const norm = (str: string) =>
    (str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

  const desc = norm(t.description || '');
  const obs = norm(t.observation || '');
  const combined = `${desc} ${obs}`;

  if (combined.includes('saldo bloqueado')) return false;

  return (
    combined.includes('saldo anterior') ||
    combined.includes('saldo do mes anterior') ||
    combined.includes('saldo mes anterior') ||
    combined.includes('saldo inicial')
  );
}

function inferDefaultTargetMonthKey(dateStr: string): string {
  try {
    const parsed = parseISO(dateStr);
    if (isNaN(parsed.getTime())) return getMonthKey(new Date());
    // Se foi lançado nos últimos dias do mês anterior (ex: 30/10 para novembro), sugere o mês seguinte
    const day = parsed.getDate();
    const target = day >= 25 ? addMonths(parsed, 1) : parsed;
    return getMonthKey(target);
  } catch {
    return getMonthKey(new Date());
  }
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const label = format(new Date(y, m - 1, 1), 'MMMM yyyy', { locale: ptBR });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

interface OpeningBalanceCleanupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const OpeningBalanceCleanupDialog: React.FC<OpeningBalanceCleanupDialogProps> = ({
  open,
  onOpenChange,
}) => {
  const { transactions, bulkDeleteTransactions, bulkSetOpeningBalances, userSettings } = useAppStore();

  const legacyItems = useMemo(() => {
    return transactions
      .filter(isLegacyOpeningBalanceTransaction)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [transactions]);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [convertToOpeningBalance, setConvertToOpeningBalance] = useState<boolean>(true);
  const [targetMonthOverrides, setTargetMonthOverrides] = useState<Record<string, string>>({});
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    if (open) {
      setSelectedIds(legacyItems.map((t) => t.id));
      const initialTargets: Record<string, string> = {};
      legacyItems.forEach((t) => {
        initialTargets[t.id] = inferDefaultTargetMonthKey(t.date);
      });
      setTargetMonthOverrides(initialTargets);
      setConvertToOpeningBalance(true);
    }
  }, [open, legacyItems]);

  const currencyFormatter = useMemo(() => {
    return new Intl.NumberFormat(userSettings.language || 'pt-BR', {
      style: 'currency',
      currency: userSettings.currency || 'BRL',
    });
  }, [userSettings.language, userSettings.currency]);

  const toggleItem = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleAll = () => {
    if (selectedIds.length === legacyItems.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(legacyItems.map((t) => t.id));
    }
  };

  const toggleMonthMode = (t: Transaction) => {
    try {
      const parsed = parseISO(t.date);
      const sameMonth = getMonthKey(parsed);
      const nextMonth = getMonthKey(addMonths(parsed, 1));
      const current = targetMonthOverrides[t.id] || inferDefaultTargetMonthKey(t.date);
      setTargetMonthOverrides((prev) => ({
        ...prev,
        [t.id]: current === sameMonth ? nextMonth : sameMonth,
      }));
    } catch {
      // ignore
    }
  };

  const handleConfirmCleanup = async () => {
    if (selectedIds.length === 0) return;
    setIsProcessing(true);

    try {
      const selectedTransactions = legacyItems.filter((t) => selectedIds.includes(t.id));

      if (convertToOpeningBalance) {
        const entriesToSave: Record<string, OpeningBalanceEntry> = {};
        selectedTransactions.forEach((t) => {
          const monthKey = targetMonthOverrides[t.id] || inferDefaultTargetMonthKey(t.date);
          const signedAmount = t.type === 'expense' ? -Math.abs(t.amount) : Math.abs(t.amount);
          const existingSum = entriesToSave[monthKey]?.amount || 0;
          entriesToSave[monthKey] = {
            amount: existingSum + signedAmount,
            source: 'import',
            description: t.description || 'SALDO ANTERIOR',
            referenceDate: format(parseISO(t.date), 'dd/MM/yyyy'),
            updatedAt: new Date().toISOString(),
          };
        });
        await bulkSetOpeningBalances(entriesToSave);
      }

      await bulkDeleteTransactions(selectedIds);

      toast.success(
        convertToOpeningBalance
          ? `${selectedIds.length} lançamento(s) convertido(s) em Saldo Inicial e removidos das receitas/despesas!`
          : `${selectedIds.length} lançamento(s) antigo(s) de saldo removido(s) com sucesso!`
      );
      onOpenChange(false);
    } catch (error) {
      console.error('Error cleaning up legacy opening balances:', error);
      toast.error('Não foi possível concluir a limpeza dos lançamentos.');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px] max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-primary" />
            Assistente de Limpeza de Saldo Anterior
          </DialogTitle>
          <DialogDescription>
            Esta ação é <strong>100% opcional</strong>. Seus meses anteriores permanecem intactos até que você revise e autorize a limpeza abaixo.
          </DialogDescription>
        </DialogHeader>

        {legacyItems.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              Nenhum lançamento antigo de "Saldo Anterior" encontrado!
            </p>
            <p className="text-xs text-zinc-500">
              Seus gráficos de receitas e despesas já estão limpos.
            </p>
          </div>
        ) : (
          <div className="space-y-4 overflow-y-auto pr-1 py-2 flex-1">
            <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-xl p-3 text-xs text-amber-800 dark:text-amber-300 flex gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                Encontramos <strong>{legacyItems.length}</strong> lançamento(s) antigo(s) registrado(s) manualmente como receita ou despesa de saldo anterior. Você pode removê-los para limpar seus gráficos e, se quiser, convertê-los automaticamente em <strong>Saldo Inicial</strong>.
              </div>
            </div>

            <label className="flex items-start gap-3 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 cursor-pointer">
              <input
                type="checkbox"
                checked={convertToOpeningBalance}
                onChange={(e) => setConvertToOpeningBalance(e.target.checked)}
                className="mt-0.5 rounded border-zinc-300 dark:border-zinc-700 text-primary focus:ring-primary"
              />
              <div className="text-xs space-y-0.5">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 block">
                  Converter em "Saldo Inicial" dos respectivos meses antes de remover
                </span>
                <span className="text-zinc-500 block">
                  Recomendado: preserva a soma correta do extrato (Saldo Inicial + Receitas - Despesas) sem poluir seus gráficos.
                </span>
              </div>
            </label>

            <div className="flex items-center justify-between text-xs text-zinc-500 px-1">
              <span>Selecione os itens para processar:</span>
              <button
                type="button"
                onClick={toggleAll}
                className="text-primary hover:underline font-medium"
              >
                {selectedIds.length === legacyItems.length ? 'Desmarcar todos' : 'Selecionar todos'}
              </button>
            </div>

            <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
              {legacyItems.map((item) => {
                const isChecked = selectedIds.includes(item.id);
                const targetKey = targetMonthOverrides[item.id] || inferDefaultTargetMonthKey(item.date);
                return (
                  <div
                    key={item.id}
                    className={`p-3 rounded-xl border transition-colors ${
                      isChecked
                        ? 'border-primary/40 bg-primary/5'
                        : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 opacity-70'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleItem(item.id)}
                        className="mt-1 rounded border-zinc-300 dark:border-zinc-700 text-primary focus:ring-primary"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                            {item.description}
                          </span>
                          <span
                            className={`text-sm font-semibold whitespace-nowrap ${
                              item.type === 'income' ? 'text-[#01bfa5]' : 'text-[#ee5350]'
                            }`}
                          >
                            {item.type === 'income' ? '+' : '-'} {currencyFormatter.format(item.amount)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mt-1 text-xs text-zinc-500">
                          <span>
                            Lançado em {format(parseISO(item.date), 'dd/MM/yyyy')} •{' '}
                            {item.type === 'income' ? 'Receita' : 'Despesa'}
                          </span>
                          {convertToOpeningBalance && isChecked && (
                            <button
                              type="button"
                              onClick={() => toggleMonthMode(item)}
                              title="Clique para alternar entre o mesmo mês ou o mês seguinte"
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-primary bg-primary/10 hover:bg-primary/20 px-2 py-0.5 rounded-full transition-colors"
                            >
                              <ArrowRight className="w-3 h-3" />
                              Saldo Inicial de {formatMonthLabel(targetKey)}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <DialogFooter className="pt-3 border-t border-border gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isProcessing}>
            {legacyItems.length === 0 ? 'Fechar' : 'Manter como está'}
          </Button>
          {legacyItems.length > 0 && (
            <Button
              variant="destructive"
              onClick={handleConfirmCleanup}
              disabled={selectedIds.length === 0 || isProcessing}
              className="gap-2"
            >
              <Trash2 className="w-4 h-4" />
              {isProcessing
                ? 'Processando...'
                : convertToOpeningBalance
                ? `Migrar e limpar (${selectedIds.length})`
                : `Remover selecionados (${selectedIds.length})`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
