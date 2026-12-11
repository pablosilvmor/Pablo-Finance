import React, { useMemo } from 'react';
import { format, parseISO } from 'date-fns';
import { PieChart, Pie, Cell } from 'recharts';
import { Category, Transaction } from '../types';
import { OpeningBalanceEntry } from '../lib/store';

interface PdfExecutiveCoverProps {
  logoSrc: string | null;
  profileName: string;
  periodLabel: string;
  generatedAt: string;
  transactions: Transaction[];
  categories: Category[];
  currencyFormatter: Intl.NumberFormat;
  openingEntry?: OpeningBalanceEntry;
}

interface CategorySlice {
  name: string;
  value: number;
  color: string;
  percentage: number;
}

const FALLBACK_COLORS = [
  '#8b5cf6',
  '#01bfa5',
  '#ee5350',
  '#3b82f6',
  '#f59e0b',
  '#ec4899',
  '#6366f1',
  '#14b8a6',
];

function buildCategoryBreakdown(
  items: Transaction[],
  categories: Category[],
  total: number,
  maxVisible: number
): { slices: CategorySlice[]; topCategory: CategorySlice | null } {
  if (items.length === 0 || total <= 0) {
    return { slices: [], topCategory: null };
  }

  const map = new Map<string, { name: string; value: number; color: string }>();

  items.forEach((t, idx) => {
    const cat = categories.find((c) => c.id === t.categoryId);
    const key = cat ? cat.id : '__uncategorized__';
    const name = cat?.name || 'Sem categoria';
    const color = cat?.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length];

    const prev = map.get(key);
    if (prev) {
      prev.value += t.amount;
    } else {
      map.set(key, { name, value: t.amount, color });
    }
  });

  const sorted: CategorySlice[] = Array.from(map.values())
    .filter((entry) => entry.value > 0)
    .sort((a, b) => b.value - a.value)
    .map((entry) => ({
      ...entry,
      percentage: (entry.value / total) * 100,
    }));

  const topCategory = sorted[0] || null;

  if (sorted.length <= maxVisible) {
    return { slices: sorted, topCategory };
  }

  const head = sorted.slice(0, maxVisible);
  const tail = sorted.slice(maxVisible);
  const othersValue = tail.reduce((acc, item) => acc + item.value, 0);

  return {
    slices: [
      ...head,
      {
        name: `Outras categorias (${tail.length})`,
        value: othersValue,
        color: '#94a3b8',
        percentage: (othersValue / total) * 100,
      },
    ],
    topCategory,
  };
}

export const PdfExecutiveCover: React.FC<PdfExecutiveCoverProps> = ({
  logoSrc,
  profileName,
  periodLabel,
  generatedAt,
  transactions,
  categories,
  currencyFormatter,
  openingEntry,
}) => {
  const analytics = useMemo(() => {
    const active = transactions.filter((t) => !t.ignored);
    const incomes = active.filter((t) => t.type === 'income');
    const expenses = active.filter((t) => t.type === 'expense');

    const totalIncome = incomes.reduce((acc, t) => acc + t.amount, 0);
    const totalExpense = expenses.reduce((acc, t) => acc + t.amount, 0);
    const periodBalance = totalIncome - totalExpense;
    const hasOpening = Boolean(openingEntry);
    const openingAmount = openingEntry ? openingEntry.amount : 0;
    const finalBalance = openingAmount + periodBalance;

    const avgExpense = expenses.length > 0 ? totalExpense / expenses.length : null;
    const commitmentPct = totalIncome > 0 ? (totalExpense / totalIncome) * 100 : null;
    const retainedPct = totalIncome > 0 ? ((totalIncome - totalExpense) / totalIncome) * 100 : null;

    const expenseBreakdown = buildCategoryBreakdown(expenses, categories, totalExpense, 6);
    const incomeBreakdown = buildCategoryBreakdown(incomes, categories, totalIncome, 5);

    const largestExpense =
      expenses.length > 0
        ? expenses.reduce((max, curr) => (curr.amount > max.amount ? curr : max), expenses[0])
        : null;

    // Dia com maior movimentação financeira (soma dos valores movimentados no dia)
    const dayMap = new Map<string, { date: string; volume: number; count: number }>();
    active.forEach((t) => {
      const prev = dayMap.get(t.date);
      if (prev) {
        prev.volume += t.amount;
        prev.count += 1;
      } else {
        dayMap.set(t.date, { date: t.date, volume: t.amount, count: 1 });
      }
    });

    const busiestDay =
      dayMap.size > 0
        ? Array.from(dayMap.values()).reduce((max, curr) =>
            curr.volume > max.volume ? curr : max
          )
        : null;

    const maxFlow = Math.max(totalIncome, totalExpense, 1);

    return {
      totalCount: active.length,
      incomeCount: incomes.length,
      expenseCount: expenses.length,
      totalIncome,
      totalExpense,
      periodBalance,
      hasOpening,
      openingAmount,
      finalBalance,
      avgExpense,
      commitmentPct,
      retainedPct,
      expenseSlices: expenseBreakdown.slices,
      topExpenseCategory: expenseBreakdown.topCategory,
      incomeSlices: incomeBreakdown.slices,
      largestExpense,
      busiestDay,
      incomeBarWidth: totalIncome > 0 ? Math.max(4, (totalIncome / maxFlow) * 100) : 0,
      expenseBarWidth: totalExpense > 0 ? Math.max(4, (totalExpense / maxFlow) * 100) : 0,
    };
  }, [transactions, categories, openingEntry]);

  const capitalizedPeriod =
    periodLabel.charAt(0).toUpperCase() + periodLabel.slice(1);

  const clampedCommitment =
    analytics.commitmentPct !== null
      ? Math.min(100, Math.max(0, analytics.commitmentPct))
      : 0;

  return (
    <div
      id="pdf-executive-cover"
      style={{
        width: '1050px',
        height: '1485px',
        backgroundColor: '#f4f7fa',
        color: '#18181b',
        fontFamily: "'Geist Variable', 'Segoe UI', Arial, sans-serif",
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* Faixa superior sutil da identidade visual DINDIN */}
      <div
        style={{
          height: '6px',
          width: '100%',
          background: 'linear-gradient(90deg, #6b21a8 0%, #8b5cf6 52%, #01bfa5 100%)',
          flexShrink: 0,
        }}
      />

      <div
        style={{
          flex: 1,
          padding: '34px 48px 60px 48px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '16px',
          boxSizing: 'border-box',
          minHeight: 0,
        }}
      >
        {/* A. CABEÇALHO EXECUTIVO */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            paddingBottom: '20px',
            borderBottom: '1px solid #e2e8f0',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              {logoSrc ? (
                <img
                  src={logoSrc}
                  alt="Dindin"
                  style={{ height: '34px', width: 'auto', objectFit: 'contain' }}
                />
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '10px',
                      backgroundColor: '#6b21a8',
                      color: '#ffffff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 800,
                      fontSize: '18px',
                    }}
                  >
                    D
                  </div>
                  <span
                    style={{
                      fontSize: '20px',
                      fontWeight: 800,
                      letterSpacing: '-0.02em',
                      color: '#6b21a8',
                    }}
                  >
                    DINDIN
                  </span>
                </div>
              )}
            </div>

            <h1
              style={{
                margin: '4px 0 0 0',
                fontSize: '28px',
                fontWeight: 800,
                letterSpacing: '-0.025em',
                color: '#0f172a',
                lineHeight: 1.15,
              }}
            >
              RELATÓRIO FINANCEIRO MENSAL
            </h1>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                fontSize: '13px',
                color: '#64748b',
                fontWeight: 500,
              }}
            >
              <span style={{ color: '#6b21a8', fontWeight: 700 }}>
                {capitalizedPeriod}
              </span>
              <span>·</span>
              <span>Titular: {profileName}</span>
              <span>·</span>
              <span>Emitido em {generatedAt}</span>
            </div>
          </div>

          <div
            style={{
              textAlign: 'right',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              gap: '4px',
            }}
          >
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: '#8b5cf6',
              }}
            >
              Resumo Executivo
            </span>
            <span
              style={{
                fontSize: '12px',
                color: '#64748b',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {analytics.totalCount}{' '}
              {analytics.totalCount === 1
                ? 'movimentação considerada'
                : 'movimentações consideradas'}
            </span>
          </div>
        </div>

        {/* B. RESUMO FINANCEIRO — INDICADORES PRINCIPAIS */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {/* 3 Cards Principais */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: '14px',
            }}
          >
            {/* Card Receitas */}
            <div
              style={{
                backgroundColor: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '16px',
                padding: '18px 20px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: '6px',
              }}
            >
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#64748b',
                }}
              >
                Total de Receitas
              </span>
              <span
                style={{
                  fontSize: '25px',
                  fontWeight: 800,
                  color: '#01bfa5',
                  fontVariantNumeric: 'tabular-nums',
                  letterSpacing: '-0.02em',
                }}
              >
                {currencyFormatter.format(analytics.totalIncome)}
              </span>
              <span
                style={{
                  fontSize: '11px',
                  color: '#64748b',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {analytics.incomeCount}{' '}
                {analytics.incomeCount === 1 ? 'entrada no período' : 'entradas no período'}
              </span>
            </div>

            {/* Card Despesas */}
            <div
              style={{
                backgroundColor: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '16px',
                padding: '18px 20px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: '6px',
              }}
            >
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#64748b',
                }}
              >
                Total de Despesas
              </span>
              <span
                style={{
                  fontSize: '25px',
                  fontWeight: 800,
                  color: '#ee5350',
                  fontVariantNumeric: 'tabular-nums',
                  letterSpacing: '-0.02em',
                }}
              >
                {currencyFormatter.format(analytics.totalExpense)}
              </span>
              <span
                style={{
                  fontSize: '11px',
                  color: '#64748b',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {analytics.expenseCount}{' '}
                {analytics.expenseCount === 1 ? 'saída no período' : 'saídas no período'}
              </span>
            </div>

            {/* Card Saldo Final */}
            <div
              style={{
                backgroundColor: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '16px',
                padding: '18px 20px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: '6px',
              }}
            >
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#64748b',
                }}
              >
                {analytics.hasOpening ? 'Saldo Final do Extrato' : 'Saldo Final do Período'}
              </span>
              <span
                style={{
                  fontSize: '25px',
                  fontWeight: 800,
                  color: analytics.hasOpening
                    ? analytics.finalBalance >= 0
                      ? '#2563eb'
                      : '#ee5350'
                    : analytics.periodBalance >= 0
                    ? '#01bfa5'
                    : '#ee5350',
                  fontVariantNumeric: 'tabular-nums',
                  letterSpacing: '-0.02em',
                }}
              >
                {currencyFormatter.format(
                  analytics.hasOpening ? analytics.finalBalance : analytics.periodBalance
                )}
              </span>
              <span
                style={{
                  fontSize: '11px',
                  color: '#64748b',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {analytics.hasOpening
                  ? `Saldo inicial: ${currencyFormatter.format(analytics.openingAmount)} · Balanço: ${currencyFormatter.format(analytics.periodBalance)}`
                  : 'Receitas menos despesas do período'}
              </span>
            </div>
          </div>

          {/* Faixa Secundária com 3 Indicadores Complementares */}
          <div
            style={{
              backgroundColor: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '14px',
              padding: '14px 20px',
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: '16px',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
                borderRight: '1px solid #e2e8f0',
                paddingRight: '12px',
              }}
            >
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 500 }}>
                Total de Movimentações
              </span>
              <span
                style={{
                  fontSize: '16px',
                  fontWeight: 700,
                  color: '#0f172a',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {analytics.totalCount} lançamentos
              </span>
              <span style={{ fontSize: '11px', color: '#71717a' }}>
                {analytics.incomeCount} receitas · {analytics.expenseCount} despesas
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
                borderRight: '1px solid #e2e8f0',
                paddingRight: '12px',
              }}
            >
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 500 }}>
                Média por Despesa
              </span>
              <span
                style={{
                  fontSize: '16px',
                  fontWeight: 700,
                  color: '#0f172a',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {analytics.avgExpense !== null
                  ? currencyFormatter.format(analytics.avgExpense)
                  : 'Sem despesas'}
              </span>
              <span style={{ fontSize: '11px', color: '#71717a' }}>
                {analytics.expenseCount > 0
                  ? `Baseado em ${analytics.expenseCount} ${analytics.expenseCount === 1 ? 'despesa' : 'despesas'}`
                  : 'Nenhuma saída lançada'}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 500 }}>
                Comprometimento da Receita
              </span>
              <span
                style={{
                  fontSize: '16px',
                  fontWeight: 700,
                  color:
                    analytics.commitmentPct === null
                      ? '#64748b'
                      : analytics.commitmentPct > 100
                      ? '#ee5350'
                      : analytics.commitmentPct > 80
                      ? '#d97706'
                      : '#01bfa5',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {analytics.commitmentPct !== null
                  ? `${analytics.commitmentPct.toFixed(1)}%`
                  : analytics.totalExpense > 0
                  ? 'Sem receitas'
                  : '0,0%'}
              </span>
              <span style={{ fontSize: '11px', color: '#71717a' }}>
                {analytics.commitmentPct !== null
                  ? analytics.retainedPct !== null && analytics.retainedPct >= 0
                    ? `${analytics.retainedPct.toFixed(1)}% disponível após despesas`
                    : `Excedeu em ${(analytics.commitmentPct - 100).toFixed(1)}% as receitas`
                  : 'Proporção indisponível sem receitas'}
              </span>
            </div>
          </div>
        </div>

        {/* C. INFOGRÁFICO DE RECEITAS E DESPESAS */}
        <div
          style={{
            backgroundColor: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '16px',
            padding: '18px 22px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div>
              <h2
                style={{
                  margin: 0,
                  fontSize: '15px',
                  fontWeight: 700,
                  color: '#0f172a',
                }}
              >
                Comparativo de Receitas e Despesas
              </h2>
              <p style={{ margin: '2px 0 0 0', fontSize: '11.5px', color: '#64748b' }}>
                Proporção direta entre entradas e saídas registradas no período
              </p>
            </div>
            <span
              style={{
                fontSize: '12px',
                fontWeight: 700,
                color: analytics.periodBalance >= 0 ? '#01bfa5' : '#ee5350',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              Balanço do período: {analytics.periodBalance >= 0 ? '+' : ''}
              {currencyFormatter.format(analytics.periodBalance)}
            </span>
          </div>

          {/* Barras Comparativas */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {/* Barra Receitas */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
              <span
                style={{
                  width: '74px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#334155',
                }}
              >
                Receitas
              </span>
              <div
                style={{
                  flex: 1,
                  height: '16px',
                  backgroundColor: '#f1f5f9',
                  borderRadius: '8px',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${analytics.incomeBarWidth}%`,
                    height: '100%',
                    backgroundColor: '#01bfa5',
                    borderRadius: '8px',
                  }}
                />
              </div>
              <span
                style={{
                  width: '130px',
                  textAlign: 'right',
                  fontSize: '13px',
                  fontWeight: 700,
                  color: '#01bfa5',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {currencyFormatter.format(analytics.totalIncome)}
              </span>
            </div>

            {/* Barra Despesas */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
              <span
                style={{
                  width: '74px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#334155',
                }}
              >
                Despesas
              </span>
              <div
                style={{
                  flex: 1,
                  height: '16px',
                  backgroundColor: '#f1f5f9',
                  borderRadius: '8px',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${analytics.expenseBarWidth}%`,
                    height: '100%',
                    backgroundColor: '#ee5350',
                    borderRadius: '8px',
                  }}
                />
              </div>
              <span
                style={{
                  width: '130px',
                  textAlign: 'right',
                  fontSize: '13px',
                  fontWeight: 700,
                  color: '#ee5350',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {currencyFormatter.format(analytics.totalExpense)}
              </span>
            </div>
          </div>

          {/* Barra de Saúde / Comprometimento */}
          <div
            style={{
              paddingTop: '10px',
              borderTop: '1px solid #f1f5f9',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: '11px',
                color: '#64748b',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <span>
                {analytics.commitmentPct !== null
                  ? `Uso das receitas com despesas: ${analytics.commitmentPct.toFixed(1)}%`
                  : 'Uso das receitas: sem receitas registradas'}
              </span>
              <span>
                {analytics.retainedPct !== null
                  ? analytics.retainedPct >= 0
                    ? `Saldo retido das receitas: ${analytics.retainedPct.toFixed(1)}%`
                    : `Déficit relativo: ${Math.abs(analytics.retainedPct).toFixed(1)}%`
                  : '—'}
              </span>
            </div>
            <div
              style={{
                width: '100%',
                height: '8px',
                backgroundColor: analytics.totalIncome > 0 ? '#d1fae5' : '#e2e8f0',
                borderRadius: '4px',
                overflow: 'hidden',
                display: 'flex',
              }}
            >
              {analytics.commitmentPct !== null && (
                <div
                  style={{
                    width: `${clampedCommitment}%`,
                    height: '100%',
                    backgroundColor:
                      analytics.commitmentPct > 100 ? '#dc2626' : '#ee5350',
                  }}
                />
              )}
            </div>
          </div>
        </div>

        {/* D & E. DISTRIBUIÇÃO POR CATEGORIAS (DESPESAS E RECEITAS) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1.15fr) minmax(0, 0.85fr)',
            gap: '16px',
            flex: 1,
            minHeight: 0,
          }}
        >
          {/* D. Despesas por Categoria */}
          <div
            style={{
              backgroundColor: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '16px',
              padding: '18px 20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
              }}
            >
              <h2
                style={{
                  margin: 0,
                  fontSize: '15px',
                  fontWeight: 700,
                  color: '#0f172a',
                }}
              >
                Distribuição das Despesas
              </h2>
              <span
                style={{
                  fontSize: '11.5px',
                  fontWeight: 700,
                  color: '#ee5350',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {currencyFormatter.format(analytics.totalExpense)}
              </span>
            </div>

            {analytics.expenseSlices.length > 0 ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  flex: 1,
                  justifyContent: 'space-between',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    position: 'relative',
                    height: '160px',
                  }}
                >
                  <PieChart width={160} height={160}>
                    <Pie
                      data={analytics.expenseSlices}
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={74}
                      paddingAngle={2}
                      dataKey="value"
                      stroke="none"
                      isAnimationActive={false}
                    >
                      {analytics.expenseSlices.map((entry, idx) => (
                        <Cell key={`exp-${idx}`} fill={entry.color} />
                      ))}
                    </Pie>
                  </PieChart>
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      pointerEvents: 'none',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 600,
                        color: '#64748b',
                        textTransform: 'uppercase',
                      }}
                    >
                      Despesas
                    </span>
                    <span
                      style={{
                        fontSize: '13px',
                        fontWeight: 800,
                        color: '#0f172a',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {currencyFormatter.format(analytics.totalExpense)}
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {analytics.expenseSlices.map((item, idx) => (
                    <div
                      key={`exp-row-${idx}`}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          fontSize: '12px',
                          gap: '8px',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            minWidth: 0,
                            flex: 1,
                          }}
                        >
                          <span
                            style={{
                              width: '10px',
                              height: '10px',
                              borderRadius: '3px',
                              backgroundColor: item.color,
                              flexShrink: 0,
                            }}
                          />
                          <span
                            style={{
                              color: '#18181b',
                              fontWeight: idx === 0 ? 700 : 500,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.name}
                          </span>
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            flexShrink: 0,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          <span style={{ fontWeight: 700, color: '#18181b' }}>
                            {currencyFormatter.format(item.value)}
                          </span>
                          <span
                            style={{
                              width: '44px',
                              textAlign: 'right',
                              color: '#64748b',
                              fontSize: '11px',
                            }}
                          >
                            {item.percentage.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                      <div
                        style={{
                          height: '4px',
                          width: '100%',
                          backgroundColor: '#f1f5f9',
                          borderRadius: '2px',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            width: `${Math.max(2, item.percentage)}%`,
                            height: '100%',
                            backgroundColor: item.color,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  textAlign: 'center',
                  fontSize: '12.5px',
                  color: '#64748b',
                  padding: '24px',
                }}
              >
                Nenhuma despesa registrada neste período.
              </div>
            )}
          </div>

          {/* E. Receitas por Categoria */}
          <div
            style={{
              backgroundColor: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '16px',
              padding: '18px 20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
              }}
            >
              <h2
                style={{
                  margin: 0,
                  fontSize: '15px',
                  fontWeight: 700,
                  color: '#0f172a',
                }}
              >
                Composição das Receitas
              </h2>
              <span
                style={{
                  fontSize: '11.5px',
                  fontWeight: 700,
                  color: '#01bfa5',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {currencyFormatter.format(analytics.totalIncome)}
              </span>
            </div>

            {analytics.incomeSlices.length > 0 ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  flex: 1,
                  justifyContent: 'space-between',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    position: 'relative',
                    height: '156px',
                  }}
                >
                  <PieChart width={156} height={156}>
                    <Pie
                      data={analytics.incomeSlices}
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={72}
                      paddingAngle={2}
                      dataKey="value"
                      stroke="none"
                      isAnimationActive={false}
                    >
                      {analytics.incomeSlices.map((entry, idx) => (
                        <Cell key={`inc-${idx}`} fill={entry.color} />
                      ))}
                    </Pie>
                  </PieChart>
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      pointerEvents: 'none',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 600,
                        color: '#64748b',
                        textTransform: 'uppercase',
                      }}
                    >
                      Receitas
                    </span>
                    <span
                      style={{
                        fontSize: '12px',
                        fontWeight: 800,
                        color: '#01bfa5',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {currencyFormatter.format(analytics.totalIncome)}
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
                  {analytics.incomeSlices.map((item, idx) => (
                    <div
                      key={`inc-row-${idx}`}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          fontSize: '12px',
                          gap: '8px',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            minWidth: 0,
                            flex: 1,
                          }}
                        >
                          <span
                            style={{
                              width: '10px',
                              height: '10px',
                              borderRadius: '3px',
                              backgroundColor: item.color,
                              flexShrink: 0,
                            }}
                          />
                          <span
                            style={{
                              color: '#18181b',
                              fontWeight: idx === 0 ? 700 : 500,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.name}
                          </span>
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            flexShrink: 0,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          <span style={{ fontWeight: 700, color: '#01bfa5' }}>
                            {currencyFormatter.format(item.value)}
                          </span>
                          <span
                            style={{
                              width: '40px',
                              textAlign: 'right',
                              color: '#64748b',
                              fontSize: '11px',
                            }}
                          >
                            {item.percentage.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                      <div
                        style={{
                          height: '4px',
                          width: '100%',
                          backgroundColor: '#f1f5f9',
                          borderRadius: '2px',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            width: `${Math.max(2, item.percentage)}%`,
                            height: '100%',
                            backgroundColor: item.color,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  textAlign: 'center',
                  fontSize: '12.5px',
                  color: '#64748b',
                  padding: '24px',
                }}
              >
                Nenhuma receita registrada neste período.
              </div>
            )}
          </div>
        </div>

        {/* F. VISÃO GERAL DO MÊS — INDICADORES E INSIGHTS REAIS */}
        <div
          style={{
            backgroundColor: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '16px',
            padding: '18px 22px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              borderBottom: '1px solid #f1f5f9',
              paddingBottom: '8px',
            }}
          >
            <h2
              style={{
                margin: 0,
                fontSize: '15px',
                fontWeight: 700,
                color: '#0f172a',
              }}
            >
              Visão geral do mês
            </h2>
            <span style={{ fontSize: '11px', color: '#64748b' }}>
              Indicadores objetivos calculados diretamente das movimentações do relatório
            </span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
              gap: '12px 24px',
            }}
          >
            {/* Insight 1 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, overflow: 'hidden' }}>
              <span style={{ fontSize: '11px', fontWeight: 600, color: '#64748b' }}>
                Categoria de maior gasto
              </span>
              {analytics.topExpenseCategory ? (
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px', minWidth: 0, width: '100%' }}>
                  <span
                    style={{
                      fontSize: '13px',
                      fontWeight: 700,
                      color: '#0f172a',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      minWidth: 0,
                      flex: '0 1 auto',
                    }}
                  >
                    {analytics.topExpenseCategory.name}
                  </span>
                  <span
                    style={{
                      fontSize: '13px',
                      fontWeight: 700,
                      color: '#ee5350',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    — {currencyFormatter.format(analytics.topExpenseCategory.value)}
                  </span>
                  <span
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 500,
                      color: '#64748b',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    ({analytics.topExpenseCategory.percentage.toFixed(1)}% das despesas)
                  </span>
                </div>
              ) : (
                <span style={{ fontSize: '13px', color: '#71717a' }}>
                  Sem despesas registradas no período
                </span>
              )}
            </div>

            {/* Insight 2 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, overflow: 'hidden' }}>
              <span style={{ fontSize: '11px', fontWeight: 600, color: '#64748b' }}>
                Maior despesa individual
              </span>
              {analytics.largestExpense ? (
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px', minWidth: 0, width: '100%' }}>
                  <span
                    style={{
                      fontSize: '13px',
                      fontWeight: 700,
                      color: '#0f172a',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      minWidth: 0,
                      flex: '0 1 auto',
                    }}
                  >
                    {analytics.largestExpense.description}
                  </span>
                  <span
                    style={{
                      fontSize: '13px',
                      fontWeight: 700,
                      color: '#ee5350',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    — {currencyFormatter.format(analytics.largestExpense.amount)}
                  </span>
                  <span
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 500,
                      color: '#64748b',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    ({format(parseISO(analytics.largestExpense.date), 'dd/MM/yyyy')})
                  </span>
                </div>
              ) : (
                <span style={{ fontSize: '13px', color: '#71717a' }}>
                  Sem despesas individuais no período
                </span>
              )}
            </div>

            {/* Insight 3 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, overflow: 'hidden' }}>
              <span style={{ fontSize: '11px', fontWeight: 600, color: '#64748b' }}>
                Dia de maior movimentação financeira
              </span>
              {analytics.busiestDay ? (
                <span
                  style={{
                    fontSize: '13px',
                    fontWeight: 700,
                    color: '#0f172a',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {format(parseISO(analytics.busiestDay.date), 'dd/MM/yyyy')} —{' '}
                  <span style={{ color: '#6b21a8' }}>
                    {currencyFormatter.format(analytics.busiestDay.volume)}
                  </span>{' '}
                  <span style={{ fontSize: '11.5px', fontWeight: 500, color: '#64748b' }}>
                    ({analytics.busiestDay.count}{' '}
                    {analytics.busiestDay.count === 1 ? 'lançamento' : 'lançamentos'})
                  </span>
                </span>
              ) : (
                <span style={{ fontSize: '13px', color: '#71717a' }}>
                  Sem movimentações no período
                </span>
              )}
            </div>

            {/* Insight 4 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, overflow: 'hidden' }}>
              <span style={{ fontSize: '11px', fontWeight: 600, color: '#64748b' }}>
                Disponibilidade após despesas
              </span>
              {analytics.retainedPct !== null ? (
                <span
                  style={{
                    fontSize: '13px',
                    fontWeight: 700,
                    color: '#0f172a',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {analytics.retainedPct >= 0 ? (
                    <>
                      <span style={{ color: '#01bfa5' }}>
                        {analytics.retainedPct.toFixed(1)}% da receita
                      </span>{' '}
                      disponível ({currencyFormatter.format(analytics.periodBalance)})
                    </>
                  ) : (
                    <>
                      <span style={{ color: '#ee5350' }}>
                        Despesas {Math.abs(analytics.retainedPct).toFixed(1)}% acima
                      </span>{' '}
                      das receitas ({currencyFormatter.format(analytics.periodBalance)})
                    </>
                  )}
                </span>
              ) : analytics.totalExpense > 0 ? (
                <span style={{ fontSize: '13px', color: '#ee5350', fontWeight: 600 }}>
                  Apenas saídas registradas ({currencyFormatter.format(analytics.totalExpense)})
                </span>
              ) : (
                <span style={{ fontSize: '13px', color: '#71717a' }}>
                  Sem entradas ou saídas para comparar
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
