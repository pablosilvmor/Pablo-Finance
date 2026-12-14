import React, { useState, useEffect, useMemo } from 'react';
import { useAppStore, getMonthKey } from '../lib/store';
import { Card, CardContent } from '@/components/ui/card';
import { Plus, MoreVertical, Search, Filter, ArrowUpRight, ArrowDownRight, CheckCircle2, Circle, X, Trash2, ChevronDown, ChevronLeft, ChevronRight, Download, FileText, FileSpreadsheet, ArrowUpDown, ArrowUp, ArrowDown, Edit2, Tag, FileX, EyeOff, Sparkles, RotateCcw, Maximize2, Minimize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip as UITooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { format, parseISO, isSameMonth, endOfMonth, startOfMonth, isWithinInterval, subMonths, eachMonthOfInterval } from 'date-fns';
import { ptBR, enUS, es } from 'date-fns/locale';
import { useNavigate, useLocation } from 'react-router';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { toCanvas } from 'html-to-image';
import { PieChart, Pie, Cell, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, LineChart, Line, Tooltip as RechartsTooltip } from 'recharts';
import { NewTransactionDialog } from '@/components/NewTransactionDialog';
import { MonthPicker } from '@/components/MonthPicker';
import { TransactionMenuOverlay } from '@/components/TransactionMenuOverlay';
import { ImportDataDialog } from '@/components/ImportDataDialog';
import { useTranslation } from '@/lib/i18n';
import { CategoryBadge } from '@/components/CategoryBadge';
import { InlineCategorySelect } from '@/components/InlineCategorySelect';
import { AnimatedNumber } from '@/components/AnimatedNumber';
import { iconMap } from '@/lib/icons';
import { cn } from '@/lib/utils';
import { useFocusMode } from '@/components/Layout';

import { TransactionFilterDialog, FilterConfig } from '@/components/TransactionFilterDialog';
import { isLegacyOpeningBalanceTransaction, OpeningBalanceCleanupDialog } from '@/components/OpeningBalanceCleanupDialog';
import { PdfExecutiveCover } from '@/components/PdfExecutiveCover';
import { auth } from '@/lib/firebase';

export const Transactions = () => {
  const { transactions, activeTransactions, categories, costCenters, deleteTransaction, bulkDeleteTransactions, bulkUpsertTransactions, updateTransaction, userSettings, setOpeningBalance, tags, piggyBank, viewDate: selectedDate, setViewDate: setSelectedDate } = useAppStore();
  const { isFocusMode, setIsFocusMode, toggleFocusMode } = useFocusMode();
  const getCategory = (id: string) => categories.find(c => c.id === id);
  const getTag = (id: string) => tags.find(t => t.id === id);
  const { t } = useTranslation(userSettings.language);
  const location = useLocation();

  useEffect(() => {
    if (location.state && (location.state as any).date) {
      const stateDate = new Date((location.state as any).date);
      if (stateDate.getMonth() !== selectedDate.getMonth() || stateDate.getFullYear() !== selectedDate.getFullYear()) {
        setSelectedDate(stateDate);
      }
    }
  }, [location.state]);

  const [searchTerm, setSearchTerm] = useState('');
  const [filters, setFilters] = useState<FilterConfig>({
    startDate: startOfMonth(selectedDate),
    endDate: endOfMonth(selectedDate),
    categories: [],
    tags: [],
    accounts: [],
    costCenters: [],
    statuses: [],
    type: 'all'
  });
  const [selectedTransactionIds, setSelectedTransactionIds] = useState<string[]>([]);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  
  // Update filters when selectedDate changes to keep date range synced with month selector
  useEffect(() => {
    setFilters(prev => ({
      ...prev,
      startDate: startOfMonth(selectedDate),
      endDate: endOfMonth(selectedDate)
    }));
  }, [selectedDate]);

  // Sorting State
  const [sortBy, setSortBy] = useState<'date' | 'description' | 'amount' | 'category' | 'type' | 'status'>(() => {
    return (localStorage.getItem('transactions-sort') as any) || 'date';
  });
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>(() => {
    return (localStorage.getItem('transactions-sort-order') as any) || 'desc';
  });

  useEffect(() => {
    localStorage.setItem('transactions-sort', sortBy);
    localStorage.setItem('transactions-sort-order', sortOrder);
  }, [sortBy, sortOrder]);

  const handleSort = (field: 'date' | 'description' | 'amount' | 'category' | 'type' | 'status') => {
    if (sortBy === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(field);
      setSortOrder(field === 'date' || field === 'amount' ? 'desc' : 'asc');
    }
  };

  const [selectedTransaction, setSelectedTransaction] = useState<any>(null);
  const [transactionToDelete, setTransactionToDelete] = useState<any>(null);
  const [isImportCsvOpen, setIsImportCsvOpen] = useState(false);
  const navigate = useNavigate();
  const [isNewDialogOpen, setIsNewDialogOpen] = useState(false);
  const [editingTransactionId, setEditingTransactionId] = useState<string | undefined>(undefined);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [newTransactionType, setNewTransactionType] = useState<'expense' | 'income'>('expense');
  const [isMonthPickerOpen, setIsMonthPickerOpen] = useState(false);
  const [isOpeningBalanceDialogOpen, setIsOpeningBalanceDialogOpen] = useState(false);
  const [openingBalanceAmountInput, setOpeningBalanceAmountInput] = useState('');
  const [isCleanupOpen, setIsCleanupOpen] = useState(false);
  const [pdfLogoBase64, setPdfLogoBase64] = useState<string | null>(null);
  const [pdfGeneratedAt, setPdfGeneratedAt] = useState<string>(() => format(new Date(), 'dd/MM/yyyy HH:mm'));
  const [pdfExportProgress, setPdfExportProgress] = useState<{
    active: boolean;
    percent: number;
    stepLabel: string;
    stage: 'prepare' | 'cover' | 'table' | 'charts' | 'finalize' | 'done';
  }>({
    active: false,
    percent: 0,
    stepLabel: '',
    stage: 'prepare',
  });

  useEffect(() => {
    const state = location.state as { openNew?: boolean; date?: string } | null;
    if (state?.openNew) {
      setIsMenuOpen(true);
    }
  }, [location.state]);

  const handleMenuSelect = (type: 'expense' | 'income') => {
    setIsMenuOpen(false);
    setNewTransactionType(type);
    setIsNewDialogOpen(true);
  };

  const filteredTransactions = useMemo(() => {
    return transactions.filter(t => {
      const transactionDate = parseISO(t.date);
      
      // Date Range Filter
      const isWithinDateRange = isWithinInterval(transactionDate, {
        start: filters.startDate,
        end: filters.endDate
      });
      const isSearchActive = searchTerm.trim().length > 0;
      
      if (!isWithinDateRange && !isSearchActive) return false;

      // Search Term Filter
      const searchLower = searchTerm.toLowerCase();
      const category = categories.find(c => c.id === t.categoryId);
      const formattedAmount = t.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
      
      const matchesSearch = searchTerm === '' || (
        t.description.toLowerCase().includes(searchLower) ||
        (t.observation && t.observation.toLowerCase().includes(searchLower)) ||
        (category && category.name.toLowerCase().includes(searchLower)) ||
        t.amount.toString().includes(searchLower) ||
        formattedAmount.includes(searchLower) ||
        (t.tags && t.tags.some(tagId => {
          const tag = tags.find(tg => tg.id === tagId);
          return tag && tag.name.toLowerCase().includes(searchLower);
        }))
      );
      if (!matchesSearch) return false;

      // Type Filter
      const matchesType = filters.type === 'all' || t.type === filters.type;
      if (!matchesType) return false;

      // Category Filter
      const matchesCategory = filters.categories.length === 0 || filters.categories.includes(t.categoryId);
      if (!matchesCategory) return false;

      // Tag Filter
      const matchesTag = filters.tags.length === 0 || (t.tags && t.tags.some(tagId => filters.tags.includes(tagId)));
      if (!matchesTag) return false;

      // Account Filter
      const matchesAccount = filters.accounts.length === 0 || (t.accountId && filters.accounts.includes(t.accountId));
      if (!matchesAccount) return false;

      // Cost Center Filter
      const matchesCostCenter = filters.costCenters.length === 0 || (t.costCenterId && filters.costCenters.includes(t.costCenterId));
      if (!matchesCostCenter) return false;

      // Status Filter
      const matchesStatus = filters.statuses.length === 0 || filters.statuses.includes(t.status);
      if (!matchesStatus) return false;

      return true;
    }).sort((a, b) => {
    let comparison = 0;
    switch (sortBy) {
      case 'date':
        comparison = new Date(a.date).getTime() - new Date(b.date).getTime();
        break;
      case 'description':
        comparison = a.description.localeCompare(b.description);
        break;
      case 'amount':
        comparison = a.amount - b.amount;
        break;
      case 'category':
        const catA = getCategory(a.categoryId)?.name || '';
        const catB = getCategory(b.categoryId)?.name || '';
        comparison = catA.localeCompare(catB);
        break;
      case 'type':
        comparison = a.type.localeCompare(b.type);
        break;
      case 'status':
        comparison = a.status.localeCompare(b.status);
        break;
    }
    return sortOrder === 'asc' ? comparison : -comparison;
  });
}, [transactions, filters, searchTerm, sortBy, sortOrder, categories]);

  const totalIncome = filteredTransactions.filter(t => t.type === 'income' && t.status === 'paid' && !t.ignored).reduce((acc, curr) => acc + curr.amount, 0);
  const totalExpense = filteredTransactions.filter(t => t.type === 'expense' && t.status === 'paid' && !t.ignored).reduce((acc, curr) => acc + curr.amount, 0);
  const balance = totalIncome - totalExpense;

  const isSingleMonthSelected = isSameMonth(filters.startDate, filters.endDate);
  const currentMonthKey = getMonthKey(filters.startDate);
  const currentOpeningEntry = isSingleMonthSelected ? userSettings.openingBalances?.[currentMonthKey] : undefined;
  const openingBalance = currentOpeningEntry ? currentOpeningEntry.amount : 0;
  const statementBalance = openingBalance + balance;

  const legacyOpeningBalanceTransactions = useMemo(() => {
    return transactions.filter(isLegacyOpeningBalanceTransaction);
  }, [transactions]);

  const handleOpenOpeningBalanceModal = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setOpeningBalanceAmountInput(currentOpeningEntry ? currentOpeningEntry.amount.toFixed(2) : '0.00');
    setIsOpeningBalanceDialogOpen(true);
  };

  const handleSaveOpeningBalance = async () => {
    const parsed = parseFloat(openingBalanceAmountInput.replace(',', '.'));
    if (isNaN(parsed)) {
      toast.error('Informe um valor válido.');
      return;
    }
    await setOpeningBalance(currentMonthKey, {
      amount: parsed,
      source: 'manual',
      description: 'Saldo Inicial',
      updatedAt: new Date().toISOString(),
    });
    toast.success('Saldo Inicial atualizado com sucesso!');
    setIsOpeningBalanceDialogOpen(false);
  };

  const handleClearOpeningBalance = async () => {
    await setOpeningBalance(currentMonthKey, null);
    toast.success('Saldo Inicial removido deste mês.');
    setIsOpeningBalanceDialogOpen(false);
  };

  const expensesData = useMemo(() => {
    const expenses = filteredTransactions.filter(t => t.type === 'expense' && !t.ignored);
    const data = expenses.reduce((acc, curr) => {
      const cat = categories.find(c => c.id === curr.categoryId);
      const name = cat?.name || 'Sem categoria';
      const color = cat?.color || '#cbd5e1';
      const icon = cat?.icon;
      const existing = acc.find((item: any) => item.name === name);
      if (existing) {
        existing.value += curr.amount;
      } else {
        acc.push({ name, value: curr.amount, color, icon });
      }
      return acc;
    }, [] as any[]);
    return data.sort((a: any, b: any) => b.value - a.value);
  }, [filteredTransactions, categories]);

  const incomesData = useMemo(() => {
    const incomes = filteredTransactions.filter(t => t.type === 'income' && !t.ignored);
    const data = incomes.reduce((acc, curr) => {
      const cat = categories.find(c => c.id === curr.categoryId);
      const name = cat?.name || 'Sem categoria';
      const color = cat?.color || '#01bfa5';
      const icon = cat?.icon;
      const existing = acc.find((item: any) => item.name === name);
      if (existing) {
        existing.value += curr.amount;
      } else {
        acc.push({ name, value: curr.amount, color, icon });
      }
      return acc;
    }, [] as any[]);
    return data.sort((a: any, b: any) => b.value - a.value);
  }, [filteredTransactions, categories]);

  const tagsExpensesData = useMemo(() => {
    const tagTotals: Record<string, number> = {};
    filteredTransactions
      .filter(t => t.type === 'expense' && !t.ignored && t.tags && t.tags.length > 0)
      .forEach(curr => {
        curr.tags!.forEach(tagId => {
          tagTotals[tagId] = (tagTotals[tagId] || 0) + curr.amount;
        });
      });

    return Object.entries(tagTotals)
      .map(([tagId, value]) => {
        const tag = tags.find(t => t.id === tagId);
        return {
          name: tag?.name || 'Sem tag',
          value,
          color: tag?.color || '#8b5cf6',
          icon: tag?.icon || 'tag',
        };
      })
      .filter(item => item.value > 0)
      .sort((a, b) => b.value - a.value);
  }, [filteredTransactions, tags]);

  const tagsIncomesData = useMemo(() => {
    const tagTotals: Record<string, number> = {};
    filteredTransactions
      .filter(t => t.type === 'income' && !t.ignored && t.tags && t.tags.length > 0)
      .forEach(curr => {
        curr.tags!.forEach(tagId => {
          tagTotals[tagId] = (tagTotals[tagId] || 0) + curr.amount;
        });
      });

    return Object.entries(tagTotals)
      .map(([tagId, value]) => {
        const tag = tags.find(t => t.id === tagId);
        return {
          name: tag?.name || 'Sem tag',
          value,
          color: tag?.color || '#01bfa5',
          icon: tag?.icon || 'tag',
        };
      })
      .filter(item => item.value > 0)
      .sort((a, b) => b.value - a.value);
  }, [filteredTransactions, tags]);

  const pdfTotalIncome = useMemo(
    () => filteredTransactions.filter(t => t.type === 'income' && !t.ignored).reduce((acc, curr) => acc + curr.amount, 0),
    [filteredTransactions]
  );
  const pdfTotalExpense = useMemo(
    () => filteredTransactions.filter(t => t.type === 'expense' && !t.ignored).reduce((acc, curr) => acc + curr.amount, 0),
    [filteredTransactions]
  );
  const pdfPeriodBalance = pdfTotalIncome - pdfTotalExpense;

  const currencyFormatter = useMemo(() => new Intl.NumberFormat(userSettings.language, { 
    style: 'currency', 
    currency: userSettings.currency 
  }), [userSettings]);

  const handleDelete = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const transaction = transactions.find(t => t.id === id);
    if (transaction) {
      setTransactionToDelete(transaction);
    }
  };

  const handleExportCSV = () => {
    const headers = ['Data', 'Descrição', 'Categoria', 'Tipo', 'Valor', 'Status', 'Observação'];
    const rows = filteredTransactions.map(t => {
      const cat = getCategory(t.categoryId);
      const type = t.type === 'income' ? 'Receita' : (t.type === 'expense' ? 'Despesa' : 'Transferência');
      const status = t.status === 'paid' ? 'Pago' : 'Pendente';
      return [
        format(parseISO(t.date), 'dd/MM/yyyy'),
        `"${t.description.replace(/"/g, '""')}"`,
        `"${cat?.name || ''}"`,
        type,
        t.amount.toString().replace('.', ','),
        status,
        `"${(t.observation || '').replace(/"/g, '""')}"`
      ].join(';');
    });

    const csvContent = [headers.join(';'), ...rows].join('\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `transacoes_${format(selectedDate, 'yyyy_MM')}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportPDF = async () => {
    if (pdfExportProgress.active) return;

    setPdfExportProgress({
      active: true,
      percent: 10,
      stepLabel: 'Preparando identidade visual e dados do período...',
      stage: 'prepare',
    });

    try {
      let logoBase64: string | null = null;
      let logoWidth = 0;
      let logoHeight = 0;
      
      try {
        const response = await fetch('https://i.imgur.com/6n9cYhs.png');
        const blob = await response.blob();
        logoBase64 = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.readAsDataURL(blob);
        });

        const imgProps = await new Promise<{w: number, h: number}>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
          img.onerror = reject;
          img.src = logoBase64!;
        });

        // Maintain perfect aspect ratio: we target a width of ~40mm
        const targetWidth = 40;
        logoWidth = targetWidth;
        logoHeight = targetWidth * (imgProps.h / imgProps.w);
        if (logoBase64) {
          setPdfLogoBase64(logoBase64);
        }
      } catch (e) {
        console.warn('Não foi possível carregar a imagem do logo.', e);
      }

      const doc = new jsPDF();
      const headers = [['Data', 'Descrição', 'Categoria', 'Tipo', 'Valor', 'Status', 'Observações']];
      
      const currencyFormatter = new Intl.NumberFormat(userSettings.language, { 
        style: 'currency', 
        currency: userSettings.currency 
      });

      const cumulativeIncome = activeTransactions.filter(t => t.type === 'income' && t.status === 'paid' && new Date(t.date) <= filters.endDate).reduce((acc, curr) => acc + curr.amount, 0);
      const cumulativeExpense = activeTransactions.filter(t => t.type === 'expense' && t.status === 'paid' && new Date(t.date) <= filters.endDate).reduce((acc, curr) => acc + curr.amount, 0);
      const saldoDoMes = cumulativeIncome - cumulativeExpense;

      const reportIncome = filteredTransactions.filter(t => t.type === 'income' && !t.ignored).reduce((acc, curr) => acc + curr.amount, 0);
      const reportExpense = filteredTransactions.filter(t => t.type === 'expense' && !t.ignored).reduce((acc, curr) => acc + curr.amount, 0);
      const reportBalance = reportIncome - reportExpense;

      const profileName = userSettings.userName?.trim() || auth.currentUser?.displayName || 'Dindin User';

      const rows = filteredTransactions.map(t => {
        const cat = getCategory(t.categoryId);
        const type = t.type === 'income' ? 'Receita' : (t.type === 'expense' ? 'Despesa' : 'Transferência');
        const status = t.status === 'paid' ? 'Pago' : 'Pendente';
        
        return [
          format(parseISO(t.date), 'dd/MM/yyyy'),
          t.description,
          cat?.name || '',
          type,
          currencyFormatter.format(t.amount),
          status,
          t.observation || '-'
        ];
      });

      const isSameMonthFilter = isSameMonth(filters.startDate, filters.endDate);
      const pdfMonthKey = getMonthKey(filters.startDate);
      const pdfOpeningEntry = isSameMonthFilter ? userSettings.openingBalances?.[pdfMonthKey] : undefined;
      const hasOpeningEntry = Boolean(pdfOpeningEntry);
      const pdfOpeningBalance = pdfOpeningEntry ? pdfOpeningEntry.amount : 0;
      const pdfFinalBalance = pdfOpeningBalance + reportIncome - reportExpense;

      const dateLocale = userSettings.language === 'en' ? enUS : userSettings.language === 'es' ? es : ptBR;
      const currentMonthLabel = isSameMonthFilter 
        ? format(filters.startDate, 'MMMM yyyy', { locale: dateLocale })
        : `${format(filters.startDate, 'dd/MM/yyyy', { locale: dateLocale })} a ${format(filters.endDate, 'dd/MM/yyyy', { locale: dateLocale })}`;
      const generatedAt = format(new Date(), 'dd/MM/yyyy HH:mm');
      setPdfGeneratedAt(generatedAt);

      setPdfExportProgress({
        active: true,
        percent: 24,
        stepLabel: 'Montando capa executiva e infográfico financeiro...',
        stage: 'cover',
      });

      // Aguarda atualização do logo/horário e montagem dos gráficos Recharts
      await new Promise(resolve => setTimeout(resolve, 650));

      const captureElementToCanvas = async (element: HTMLElement, backgroundColor: string) => {
        const width = Math.max(element.offsetWidth || 0, element.scrollWidth || 0, 1020);
        const height = Math.max(element.offsetHeight || 0, element.scrollHeight || 0, 1);

        const runCapture = (pixelRatio: number, skipFonts: boolean) =>
          toCanvas(element, {
            cacheBust: true,
            backgroundColor,
            pixelRatio,
            skipFonts,
            width,
            height,
            style: {
              position: 'relative',
              left: '0',
              top: '0',
              margin: '0',
              opacity: '1',
              visibility: 'visible',
              transform: 'none',
            },
          });

        try {
          return await runCapture(2, false);
        } catch (err) {
          console.warn('Retrying PDF capture with skipFonts...', err);
          try {
            return await runCapture(2, true);
          } catch (err2) {
            console.warn('Retrying PDF capture with pixelRatio 1...', err2);
            return await runCapture(1, true);
          }
        }
      };

      // Página 1: Capa Executiva com Infográfico Financeiro
      const coverElement = document.getElementById('pdf-executive-cover');
      if (coverElement) {
        try {
          const coverCanvas = await captureElementToCanvas(coverElement, '#f4f7fa');
          if (coverCanvas.width > 0 && coverCanvas.height > 0) {
            const coverImgData = coverCanvas.toDataURL('image/png', 1.0);
            const pageW = doc.internal.pageSize.getWidth();
            const pageH = doc.internal.pageSize.getHeight();
            doc.addImage(coverImgData, 'PNG', 0, 0, pageW, pageH);
            doc.addPage();
          }
        } catch (err) {
          console.error('Não foi possível renderizar a capa executiva do PDF.', err);
        }
      }

      setPdfExportProgress({
        active: true,
        percent: 45,
        stepLabel: 'Estruturando resumo e tabela de lançamentos...',
        stage: 'table',
      });
      await new Promise(resolve => setTimeout(resolve, 40));

      const autoTableMarginLR = 14;
      const summaryBoxWidth = doc.internal.pageSize.getWidth() - autoTableMarginLR * 2;
      const noteMaxWidth = summaryBoxWidth - 10;
      const originText = pdfOpeningEntry?.source === 'import' ? 'Importação de extrato' : 'Definido manualmente';
      const refText = pdfOpeningEntry?.referenceDate ? ` • Ref. ${pdfOpeningEntry.referenceDate}` : '';
      const openingNoteText = hasOpeningEntry && pdfOpeningEntry
        ? `Balanço do período (Receitas - Despesas): ${currencyFormatter.format(reportBalance)}   |   Saldo Inicial (${originText}${refText}) + Receitas - Despesas = Saldo Final`
        : '';

      let openingNoteLines: string[] = [];
      if (openingNoteText) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        openingNoteLines = doc.splitTextToSize(openingNoteText, noteMaxWidth);
      }

      const noteLineHeight = 3.6;
      const extraNoteHeight = openingNoteLines.length > 1 ? (openingNoteLines.length - 1) * noteLineHeight : 0;
      const openingSummaryBoxHeight = 30 + extraNoteHeight;
      const tableStartY = hasOpeningEntry ? 82 + extraNoteHeight : 75;

      autoTable(doc, {
        head: headers,
        body: rows,
        startY: tableStartY,
        margin: { top: 48, left: autoTableMarginLR, right: autoTableMarginLR }, // Increased to avoid overlap with headers on page 2+
        theme: 'grid',
        styles: {
          fontSize: 8,
          cellPadding: 3,
          overflow: 'linebreak',
          fontStyle: 'normal',
        },
        headStyles: {
          fillColor: [139, 92, 246], // Purple color from the brand
          textColor: 255,
          fontStyle: 'bold',
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252], // Zebrado (slate-50)
        },
        didParseCell: (data) => {
          if (data.section === 'body') {
            const rawRow = filteredTransactions[data.row.index];
            if (rawRow) {
              // Column 'Valor' (index 4)
              if (data.column.index === 4) {
                if (rawRow.type === 'expense') {
                  data.cell.styles.textColor = [239, 68, 68]; // Red
                } else if (rawRow.type === 'income') {
                  data.cell.styles.textColor = [34, 197, 94]; // Green
                }
              }
              // Column 'Status' (index 5)
              if (data.column.index === 5) {
                if (rawRow.status === 'pending') {
                  data.cell.styles.textColor = [239, 68, 68]; // Red
                } else if (rawRow.status === 'paid') {
                  data.cell.styles.textColor = [34, 197, 94]; // Green
                }
              }
            }
          }
        },
        didDrawPage: (data) => {
          const pageWidth = doc.internal.pageSize.getWidth();

          // Logo / Title - Header Left
          if (logoBase64 && logoWidth > 0 && logoHeight > 0) {
            doc.addImage(logoBase64, 'PNG', data.settings.margin.left, 10, logoWidth, logoHeight);
          } else {
            doc.setFontSize(22);
            doc.setTextColor(139, 92, 246); // Purple
            doc.setFont('helvetica', 'bold');
            doc.text('DINDIN', data.settings.margin.left, 20);
          }

          // Profile / User Name - Header Right
          doc.setFontSize(11);
          doc.setTextColor(100, 116, 139); // slate-500
          doc.setFont('helvetica', 'bold');
          doc.text(profileName, pageWidth - data.settings.margin.right, 20, { align: 'right' });
          
          doc.setFontSize(13);
          doc.setTextColor(50, 50, 50);
          doc.setFont('helvetica', 'normal');
          doc.text(`Relatório de Transações - ${currentMonthLabel.charAt(0).toUpperCase() + currentMonthLabel.slice(1)}`, data.settings.margin.left, 34);

          if (data.pageNumber === 1) {
             doc.setDrawColor(226, 232, 240); // zinc-200
             doc.setFillColor(248, 250, 252); // slate-50
             const w = pageWidth - data.settings.margin.left - data.settings.margin.right;
             const boxHeight = hasOpeningEntry ? openingSummaryBoxHeight : 20;
             doc.roundedRect(data.settings.margin.left, 42, w, boxHeight, 2, 2, 'FD');
             
             const totalsY = 49;
             const valY = 56;
             
             if (hasOpeningEntry && pdfOpeningEntry) {
               doc.setFontSize(8);
               doc.setTextColor(100, 116, 139); // slate-500
               doc.text('SALDO INICIAL', data.settings.margin.left + 5, totalsY);
               doc.text('(+) RECEITAS', data.settings.margin.left + w * 0.25 + 5, totalsY);
               doc.text('(-) DESPESAS', data.settings.margin.left + w * 0.5 + 5, totalsY);
               doc.text('(=) SALDO FINAL', data.settings.margin.left + w * 0.75 + 5, totalsY);

               doc.setFontSize(10);
               doc.setFont('helvetica', 'bold');
               doc.setTextColor(15, 23, 42); // slate-900
               doc.text(currencyFormatter.format(pdfOpeningBalance), data.settings.margin.left + 5, valY);

               doc.setTextColor(34, 197, 94); // green-500
               doc.text(currencyFormatter.format(reportIncome), data.settings.margin.left + w * 0.25 + 5, valY);

               doc.setTextColor(239, 68, 68); // red-500
               doc.text(currencyFormatter.format(reportExpense), data.settings.margin.left + w * 0.5 + 5, valY);

               doc.setTextColor(pdfFinalBalance >= 0 ? 37 : 239, pdfFinalBalance >= 0 ? 99 : 68, pdfFinalBalance >= 0 ? 235 : 68);
               doc.text(currencyFormatter.format(pdfFinalBalance), data.settings.margin.left + w * 0.75 + 5, valY);

               doc.setDrawColor(226, 232, 240);
               doc.line(data.settings.margin.left + 4, 61, data.settings.margin.left + w - 4, 61);

               doc.setFont('helvetica', 'normal');
               doc.setFontSize(7.5);
               doc.setTextColor(100, 116, 139);
               const linesToDraw = openingNoteLines.length > 0
                 ? openingNoteLines
                 : doc.splitTextToSize(openingNoteText, w - 10);
               linesToDraw.forEach((line: string, idx: number) => {
                 doc.text(line, data.settings.margin.left + 5, 67 + idx * noteLineHeight);
               });
             } else {
               doc.setFontSize(8);
               doc.setTextColor(100, 116, 139); // slate-500
               doc.text('SALDO DO MÊS', data.settings.margin.left + 5, totalsY);
               doc.text('RECEITAS', data.settings.margin.left + w * 0.25 + 5, totalsY);
               doc.text('DESPESAS', data.settings.margin.left + w * 0.5 + 5, totalsY);
               doc.text('BALANÇO MENSAL', data.settings.margin.left + w * 0.75 + 5, totalsY);
               
               doc.setFontSize(10);
               doc.setFont('helvetica', 'bold');
               doc.setTextColor(15, 23, 42); // slate-900
               doc.text(currencyFormatter.format(saldoDoMes), data.settings.margin.left + 5, valY);
               
               doc.setTextColor(34, 197, 94); // green-500
               doc.text(currencyFormatter.format(reportIncome), data.settings.margin.left + w * 0.25 + 5, valY);
               
               doc.setTextColor(239, 68, 68); // red-500
               doc.text(currencyFormatter.format(reportExpense), data.settings.margin.left + w * 0.5 + 5, valY);
               
               doc.setTextColor(reportBalance >= 0 ? 34 : 239, reportBalance >= 0 ? 197 : 68, reportBalance >= 0 ? 94 : 68);
               doc.text(currencyFormatter.format(reportBalance), data.settings.margin.left + w * 0.75 + 5, valY);
               
               doc.setFont('helvetica', 'normal');
             }
          }
        }
      });

      const element = document.getElementById('pdf-report-charts');
      const hasChartData =
        expensesData.length > 0 ||
        incomesData.length > 0 ||
        tagsExpensesData.length > 0 ||
        tagsIncomesData.length > 0;
      if (element && hasChartData) {
        setPdfExportProgress({
          active: true,
          percent: 56,
          stepLabel: 'Preparando gráficos e análises visuais...',
          stage: 'charts',
        });
        await new Promise(resolve => setTimeout(resolve, 250));

        const chartCards = Array.from(
          element.querySelectorAll<HTMLElement>('[data-pdf-chart-card="true"]')
        );

        if (chartCards.length > 0) {
          const margin = 14;
          const pageWidth = doc.internal.pageSize.getWidth();
          const pageHeight = doc.internal.pageSize.getHeight();
          const pdfWidth = pageWidth - margin * 2;
          const headerBottomY = 42;
          const bottomLimitY = pageHeight - 18;
          const gapBetweenCards = 6;

          const drawChartsPageHeader = () => {
            if (logoBase64 && logoWidth > 0 && logoHeight > 0) {
              doc.addImage(logoBase64, 'PNG', margin, 10, logoWidth, logoHeight);
            } else {
              doc.setFontSize(22);
              doc.setTextColor(139, 92, 246);
              doc.setFont('helvetica', 'bold');
              doc.text('DINDIN', margin, 20);
            }
            doc.setFontSize(11);
            doc.setTextColor(100, 116, 139);
            doc.setFont('helvetica', 'bold');
            doc.text(profileName, pageWidth - margin, 20, { align: 'right' });

            doc.setFontSize(13);
            doc.setTextColor(50, 50, 50);
            doc.setFont('helvetica', 'normal');
            doc.text(
              `Gráficos do Relatório - ${currentMonthLabel.charAt(0).toUpperCase() + currentMonthLabel.slice(1)}`,
              margin,
              34
            );
          };

          let hasStartedChartsPage = false;
          let currentY = headerBottomY;

          for (let cardIndex = 0; cardIndex < chartCards.length; cardIndex++) {
            const cardEl = chartCards[cardIndex];
            const chartPercent = 58 + Math.round(((cardIndex + 1) / chartCards.length) * 32);
            setPdfExportProgress({
              active: true,
              percent: chartPercent,
              stepLabel: `Renderizando gráficos (${cardIndex + 1} de ${chartCards.length})...`,
              stage: 'charts',
            });

            try {
              const cardCanvas = await captureElementToCanvas(cardEl, '#ffffff');
              if (cardCanvas.width <= 0 || cardCanvas.height <= 0) continue;

              const cardImgData = cardCanvas.toDataURL('image/png', 1.0);
              const maxSingleCardH = bottomLimitY - headerBottomY;
              let drawW = pdfWidth;
              let drawH = (cardCanvas.height * pdfWidth) / cardCanvas.width;

              if (drawH > maxSingleCardH) {
                drawH = maxSingleCardH;
                drawW = (cardCanvas.width * maxSingleCardH) / cardCanvas.height;
              }

              if (!hasStartedChartsPage) {
                doc.addPage();
                drawChartsPageHeader();
                hasStartedChartsPage = true;
                currentY = headerBottomY;
              } else if (currentY + drawH > bottomLimitY) {
                doc.addPage();
                drawChartsPageHeader();
                currentY = headerBottomY;
              }

              const drawX = margin + (pdfWidth - drawW) / 2;
              doc.addImage(cardImgData, 'PNG', drawX, currentY, drawW, drawH);
              currentY += drawH + gapBetweenCards;
            } catch (err) {
              console.warn('Could not render chart card', err);
            }
          }
        }
      }

      setPdfExportProgress({
        active: true,
        percent: 94,
        stepLabel: 'Finalizando paginação e preparando download...',
        stage: 'finalize',
      });

      const pageCount = (doc as any).internal.getNumberOfPages();
      for (let i = 1; i <= pageCount; i++) {
          doc.setPage(i);
          const str = `Página ${i} de ${pageCount}`;
          doc.setFontSize(8);
          doc.setTextColor(150, 150, 150);
          doc.setFont('helvetica', 'normal');
          const pageSize = doc.internal.pageSize;
          const pageHeight = pageSize.height ? pageSize.height : pageSize.getHeight();
          const margin = 14; 
          
          doc.text(str, margin, pageHeight - 10);
          doc.text(`Gerado em: ${generatedAt}`, pageSize.width - margin - 40, pageHeight - 10);
      }

      doc.save(`relatorio_dindin_${format(selectedDate, 'yyyy_MM')}.pdf`);

      setPdfExportProgress({
        active: true,
        percent: 100,
        stepLabel: 'Relatório PDF exportado com sucesso!',
        stage: 'done',
      });
      setTimeout(() => {
        setPdfExportProgress(prev => (prev.stage === 'done' ? { ...prev, active: false } : prev));
      }, 1900);
    } catch (err) {
      console.error('Erro ao gerar relatório PDF:', err);
      toast.error('Não foi possível gerar o relatório PDF.');
      setPdfExportProgress(prev => ({ ...prev, active: false }));
    }
  };

  const confirmDelete = async (type: 'single' | 'future' | 'all') => {
    if (!transactionToDelete) return;

    if (type === 'single') {
      deleteTransaction(transactionToDelete.id).catch(console.error);
    } else {
      const baseDate = new Date(transactionToDelete.date);
      const groupId = transactionToDelete.groupId;
      const idsToDelete: string[] = [];
      
      transactions.forEach(t => {
        const isSameGroup = groupId && t.groupId === groupId;
        const isSameSeriesFallback = !groupId && 
          t.description === transactionToDelete.description && 
          t.categoryId === transactionToDelete.categoryId && 
          t.type === transactionToDelete.type;

        if (!isSameGroup && !isSameSeriesFallback) return;

        if (type === 'all') {
          idsToDelete.push(t.id);
        } else if (type === 'future' && new Date(t.date) >= baseDate) {
          idsToDelete.push(t.id);
        }
      });

      if (idsToDelete.length > 0) {
        bulkDeleteTransactions(idsToDelete).catch(console.error);
      }
    }

    toast.success(t('transactionDeleted'));
    setTransactionToDelete(null);
  };

  const handleToggleStatus = (id: string, currentStatus: 'paid' | 'pending', e: React.MouseEvent) => {
    e.stopPropagation();
    updateTransaction(id, { status: currentStatus === 'paid' ? 'pending' : 'paid' });
    toast.success(currentStatus === 'paid' ? 'Transação marcada como pendente!' : 'Transação marcada como paga!');
  };

  const handleToggleIgnore = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const transaction = transactions.find(t => t.id === id);
    if (transaction) {
      updateTransaction(id, { ignored: !transaction.ignored });
      toast.success(transaction.ignored ? 'Transação restaurada!' : 'Transação ignorada!');
    }
  };

  const handleDeleteSelected = () => {
    if (selectedTransactionIds.length === 0) return;
    bulkDeleteTransactions(selectedTransactionIds).then(() => {
      toast.success(`${selectedTransactionIds.length} ${selectedTransactionIds.length === 1 ? 'item excluído' : 'itens excluídos'}!`);
      setSelectedTransactionIds([]);
      setIsSelectionMode(false);
    }).catch(console.error);
  };

  const toggleSelection = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const isSelected = selectedTransactionIds.includes(id);
    const newSelection = isSelected 
      ? selectedTransactionIds.filter(item => item !== id)
      : [...selectedTransactionIds, id];
      
    setSelectedTransactionIds(newSelection);
    
    if (newSelection.length === 0) {
      setIsSelectionMode(false);
    } else {
      setIsSelectionMode(true);
    }
  };

  const toggleAllSelection = () => {
    if (selectedTransactionIds.length === filteredTransactions.length && filteredTransactions.length > 0) {
      setSelectedTransactionIds([]);
      setIsSelectionMode(false);
    } else if (filteredTransactions.length > 0) {
      setSelectedTransactionIds(filteredTransactions.map(t => t.id));
      setIsSelectionMode(true);
    }
  };

  const formatCurrency = (value: number) => {
    if (!userSettings.showValues) return `${userSettings.currency === 'BRL' ? 'R$' : userSettings.currency === 'USD' ? '$' : '€'} •••••`;
    // Prevent -R$ 0,00 by normalizing values very close to zero
    const normalizedVal = Math.abs(value) < 0.005 ? 0 : value;
    return new Intl.NumberFormat(userSettings.language, { 
      style: 'currency', 
      currency: userSettings.currency 
    }).format(normalizedVal);
  };

  const dailyBalances = useMemo(() => {
    const results: Record<string, number> = {};
    const sortedDates = [...new Set(filteredTransactions.map(t => t.date))].sort((a,b) => b.localeCompare(a));
    
    sortedDates.forEach(date => {
       if (currentOpeningEntry) {
         const monthStart = startOfMonth(filters.startDate);
         const upToDateInMonth = transactions.filter(t => {
           if (t.ignored || t.status !== 'paid') return false;
           const td = parseISO(t.date);
           return td >= monthStart && t.date <= date;
         });
         const income = upToDateInMonth.filter(t => t.type === 'income').reduce((s, c) => s + c.amount, 0);
         const expense = upToDateInMonth.filter(t => t.type === 'expense').reduce((s, c) => s + c.amount, 0);
         results[date] = currentOpeningEntry.amount + income - expense;
       } else {
         const upToDate = transactions.filter(t => !t.ignored && t.status === 'paid' && t.date <= date);
         const income = upToDate.filter(t => t.type === 'income').reduce((s, c) => s + c.amount, 0);
         const expense = upToDate.filter(t => t.type === 'expense').reduce((s, c) => s + c.amount, 0);
         results[date] = income - expense;
       }
    });
    return results;
  }, [transactions, filteredTransactions, currentOpeningEntry, filters.startDate]);

  const periodDisplayLabel = isSameMonth(filters.startDate, filters.endDate) &&
    filters.startDate.getTime() === startOfMonth(filters.startDate).getTime() &&
    filters.endDate.getTime() === endOfMonth(filters.endDate).getTime()
    ? (() => {
        const formatted = format(filters.startDate, 'MMMM yyyy', { locale: userSettings.language === 'en' ? enUS : userSettings.language === 'es' ? es : ptBR });
        return formatted.charAt(0).toUpperCase() + formatted.slice(1);
      })()
    : `${format(filters.startDate, 'dd/MM/yyyy')} a ${format(filters.endDate, 'dd/MM/yyyy')}`;

  return (
    <div
      className={cn(
        "md:h-full md:flex md:flex-col md:overflow-hidden transition-all duration-300",
        isFocusMode
          ? "max-w-none w-full mx-0 pb-4 md:pb-0 space-y-3"
          : "max-w-7xl mx-auto pb-20 md:pb-0 space-y-6"
      )}
    >
      <ImportDataDialog open={isImportCsvOpen} onOpenChange={setIsImportCsvOpen} />

      {isFocusMode ? (
        <div className="shrink-0 sticky top-0 z-30 rounded-2xl bg-white/95 dark:bg-[#2C2C2E]/95 backdrop-blur-xl border border-zinc-200/80 dark:border-zinc-700/80 shadow-md px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="flex items-center gap-1">
              <button
                onClick={() => {
                  const prev = new Date(selectedDate);
                  prev.setMonth(prev.getMonth() - 1);
                  setSelectedDate(prev);
                }}
                className="p-1.5 hover:bg-[#8B5CF6]/10 rounded-full transition-colors"
                title="Mês anterior"
              >
                <ChevronLeft className="w-4 h-4 text-[#8B5CF6]" />
              </button>
              <button
                type="button"
                onClick={() => setIsMonthPickerOpen(true)}
                className="text-[#8B5CF6] font-semibold text-xs sm:text-sm text-center cursor-pointer select-none hover:bg-[#8B5CF6]/10 transition-colors border border-[#8B5CF6]/60 rounded-full px-3 py-1"
              >
                {periodDisplayLabel}
              </button>
              <button
                onClick={() => {
                  const next = new Date(selectedDate);
                  next.setMonth(next.getMonth() + 1);
                  setSelectedDate(next);
                }}
                className="p-1.5 hover:bg-[#8B5CF6]/10 rounded-full transition-colors"
                title="Próximo mês"
              >
                <ChevronRight className="w-4 h-4 text-[#8B5CF6]" />
              </button>
            </div>

            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 bg-zinc-100 dark:bg-zinc-800 px-2.5 py-1 rounded-full shrink-0">
              {filteredTransactions.length} {filteredTransactions.length === 1 ? 'item' : 'itens'}
            </span>

            <div className="hidden xl:flex items-center gap-3 text-xs pl-2 border-l border-zinc-200 dark:border-zinc-700">
              <span className="text-[#01bfa5] font-semibold">+{formatCurrency(totalIncome)}</span>
              <span className="text-[#ee5350] font-semibold">-{formatCurrency(totalExpense)}</span>
              <span className="text-[#50A2FF] font-semibold">Saldo: {formatCurrency(statementBalance)}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <div className="hidden sm:flex items-center gap-1 bg-zinc-100 dark:bg-zinc-900 p-0.5 rounded-full border border-zinc-200 dark:border-zinc-800">
              <Button
                variant={filters.type === 'all' ? 'secondary' : 'ghost'}
                size="sm"
                className="rounded-full h-7 px-2.5 text-xs"
                onClick={() => setFilters(prev => ({ ...prev, type: 'all' }))}
              >
                {t('all')}
              </Button>
              <Button
                variant={filters.type === 'income' ? 'secondary' : 'ghost'}
                size="sm"
                className="rounded-full h-7 px-2.5 text-xs"
                onClick={() => setFilters(prev => ({ ...prev, type: 'income' }))}
              >
                {t('incomes')}
              </Button>
              <Button
                variant={filters.type === 'expense' ? 'secondary' : 'ghost'}
                size="sm"
                className="rounded-full h-7 px-2.5 text-xs"
                onClick={() => setFilters(prev => ({ ...prev, type: 'expense' }))}
              >
                {t('expenses')}
              </Button>
            </div>

            <TransactionFilterDialog
              categories={categories}
              tags={tags}
              costCenters={costCenters}
              accounts={piggyBank}
              currentFilters={filters}
              onApply={(newFilters) => setFilters(newFilters)}
            />

            <div className="relative w-40 sm:w-56">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
              <Input
                placeholder="Buscar..."
                className="h-8 pl-8 pr-7 text-xs rounded-full bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              {searchTerm && (
                <button onClick={() => setSearchTerm('')} className="absolute right-2.5 top-2">
                  <X className="h-3.5 w-3.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100" />
                </button>
              )}
            </div>

            <NewTransactionDialog
              open={isNewDialogOpen}
              onOpenChange={(open) => {
                setIsNewDialogOpen(open);
                if (!open) setEditingTransactionId(undefined);
              }}
              initialDate={(location.state as any)?.date}
              initialType={newTransactionType}
              transactionId={editingTransactionId}
            />

            {isSelectionMode && selectedTransactionIds.length > 0 && (
              <Button
                variant="destructive"
                size="sm"
                className="rounded-full h-8 px-3 text-xs bg-red-500 hover:bg-red-600 gap-1"
                onClick={handleDeleteSelected}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir ({selectedTransactionIds.length})</span>
              </Button>
            )}

            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsFocusMode(false)}
              title="Restaurar visualização padrão (Esc)"
              className="rounded-full h-8 px-3 text-xs gap-1.5 bg-[#8B5CF6]/10 hover:bg-[#8B5CF6]/20 text-[#8B5CF6] dark:text-[#a78bfa] border-[#8B5CF6]/30 font-semibold"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Sair do Modo Foco</span>
            </Button>
          </div>
        </div>
      ) : (
      <div className="shrink-0 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 py-4 -mt-4 -mx-4 md:-mx-0 px-4 md:px-0">
        <div className="flex flex-col md:flex-row md:items-center gap-4">
          <h1 className="text-2xl font-bold text-zinc-900 dark:text-white shrink-0 text-center md:text-left">{t('transactions')}</h1>
          <div className="flex items-center justify-center gap-2">
            <button onClick={() => {
              const prev = new Date(selectedDate);
              prev.setMonth(prev.getMonth() - 1);
              setSelectedDate(prev);
            }} className="p-2 hover:bg-[#8B5CF6]/10 rounded-full transition-colors">
              <ChevronLeft className="w-5 h-5 text-[#8B5CF6]" />
            </button>
            
            <div 
              className="text-[#8B5CF6] font-semibold text-base min-w-[120px] text-center cursor-pointer select-none hover:bg-[#8B5CF6]/10 transition-colors border-[1.5px] border-[#8B5CF6] rounded-full px-4 py-1.5"
              onClick={() => setIsMonthPickerOpen(true)}
            >
              {isSameMonth(filters.startDate, filters.endDate) && 
               filters.startDate.getTime() === startOfMonth(filters.startDate).getTime() && 
               filters.endDate.getTime() === endOfMonth(filters.endDate).getTime() ? (
                periodDisplayLabel
              ) : (
                <span className="text-sm">{periodDisplayLabel}</span>
              )}
            </div>

            <button onClick={() => {
              const next = new Date(selectedDate);
              next.setMonth(next.getMonth() + 1);
              setSelectedDate(next);
            }} className="p-2 hover:bg-[#8B5CF6]/10 rounded-full transition-colors">
              <ChevronRight className="w-5 h-5 text-[#8B5CF6]" />
            </button>
          </div>
        </div>
        <div className="flex flex-col md:flex-row flex-wrap items-center justify-center md:justify-end gap-3 w-full lg:w-auto">
          <div className="order-4 md:order-0 w-full md:w-auto flex justify-center">
            <NewTransactionDialog 
              open={isNewDialogOpen} 
              onOpenChange={(open) => {
                setIsNewDialogOpen(open);
                if (!open) setEditingTransactionId(undefined);
              }}
              initialDate={(location.state as any)?.date}
              initialType={newTransactionType}
              transactionId={editingTransactionId}
            />
          </div>
          <div className="flex items-center justify-center gap-2 w-full md:w-auto order-2 md:order-1">
            <div className="flex items-center gap-1 bg-zinc-100 dark:bg-zinc-900 p-1 rounded-full border border-zinc-200 dark:border-zinc-800 overflow-x-auto max-w-full no-scrollbar shrink-0">
              <Button 
                variant={filters.type === 'all' ? 'secondary' : 'ghost'} 
                size="sm" 
                className="rounded-full h-8 px-3 text-xs shrink-0"
                onClick={() => setFilters(prev => ({ ...prev, type: 'all' }))}
              >
                {t('all')}
              </Button>
              <Button 
                variant={filters.type === 'income' ? 'secondary' : 'ghost'} 
                size="sm" 
                className="rounded-full h-8 px-3 text-xs shrink-0"
                onClick={() => setFilters(prev => ({ ...prev, type: 'income' }))}
              >
                {t('incomes')}
              </Button>
              <Button 
                variant={filters.type === 'expense' ? 'secondary' : 'ghost'} 
                size="sm" 
                className="rounded-full h-8 px-3 text-xs shrink-0"
                onClick={() => setFilters(prev => ({ ...prev, type: 'expense' }))}
              >
                {t('expenses')}
              </Button>
            </div>
            
            <div className="flex items-center gap-1 shrink-0">
              <TransactionFilterDialog 
                categories={categories}
                tags={tags}
                costCenters={costCenters}
                accounts={piggyBank}
                currentFilters={filters}
                onApply={(newFilters) => setFilters(newFilters)}
              />
            </div>
          </div>
          <div className="flex flex-col md:flex-row items-center justify-end gap-2 w-full md:w-auto order-3 md:order-2">
            <div className="flex items-center gap-2 w-full md:w-auto">
              <div className="relative flex-1 md:w-64">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <Input
                  placeholder="Buscar transação, valor, tag, obs..."
                  title="Busca avançada: descrição, categoria, tags, valor, observação"
                  className="pl-9 pr-9 rounded-full bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 w-full transition-shadow duration-200"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                {searchTerm && (
                  <button
                    onClick={() => setSearchTerm('')}
                    className="absolute right-3 top-2.5"
                  >
                    <X className="h-4 w-4 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100" />
                  </button>
                )}
              </div>
              
              <div className="flex items-center gap-2">
                <Button 
                  variant="outline" 
                   size="sm" 
                   className={cn(
                     "rounded-full gap-2 border-zinc-200 dark:border-zinc-800 h-9",
                     isSelectionMode && "bg-purple-100 dark:bg-purple-900/30 border-purple-500 text-purple-600"
                   )}
                   onClick={() => {
                     setIsSelectionMode(!isSelectionMode);
                     if (isSelectionMode) setSelectedTransactionIds([]);
                   }}
                 >
                   <CheckCircle2 className="w-4 h-4" />
                   <span className="hidden sm:inline">{isSelectionMode ? 'Cancelar Seleção' : 'Selecionar'}</span>
                 </Button>

                <Button 
                  variant="outline" 
                  size="sm" 
                  className="rounded-full gap-2 border-zinc-200 dark:border-zinc-800 h-9"
                  onClick={() => setIsImportCsvOpen(true)}
                >
                  <ArrowUpRight className="w-4 h-4" />
                  <span className="hidden sm:inline">Importar</span>
                </Button>

                <DropdownMenu>
                  <DropdownMenuTrigger render={
                    <Button variant="outline" size="sm" className="rounded-full gap-2 border-zinc-200 dark:border-zinc-800 h-9">
                      <Download className="w-4 h-4" />
                      <span className="hidden sm:inline">Exportar</span>
                    </Button>
                  } />
                  <DropdownMenuContent align="end" className="bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800">
                    <DropdownMenuItem onClick={handleExportPDF} className="gap-2 focus:bg-zinc-100 dark:focus:bg-zinc-800">
                      <FileText className="w-4 h-4 text-red-500" />
                      Exportar PDF
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handleExportCSV} className="gap-2 focus:bg-zinc-100 dark:focus:bg-zinc-800">
                      <FileSpreadsheet className="w-4 h-4 text-green-500" />
                      Exportar CSV
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={toggleFocusMode}
                  title="Expandir tabela (Modo Foco)"
                  className="rounded-full gap-2 border-zinc-200 dark:border-zinc-800 h-9 hover:border-[#8B5CF6]/50 hover:text-[#8B5CF6]"
                >
                  <Maximize2 className="w-4 h-4" />
                  <span className="hidden xl:inline">Modo Foco</span>
                </Button>
              </div>
            </div>
          </div>
          {isSelectionMode && selectedTransactionIds.length > 0 && (
            <div className="shrink-0 flex items-center justify-center gap-2 order-4">
              <Button 
                variant="outline" 
                size="sm" 
                className="rounded-full h-8 px-3 text-xs shrink-0"
                onClick={() => {
                  setSelectedTransactionIds([]);
                  setIsSelectionMode(false);
                }}
              >
                Cancelar
              </Button>
              <Button 
                variant="destructive" 
                size="sm" 
                className="rounded-full h-8 px-3 text-xs shrink-0 bg-red-500 hover:bg-red-600 space-x-1"
                onClick={handleDeleteSelected}
              >
                <Trash2 className="w-3 h-3" />
                <span>Excluir ({selectedTransactionIds.length})</span>
              </Button>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card 
          className="rounded-2xl border border-transparent hover:border-primary/50 hover:shadow-lg hover:shadow-primary/20 shadow-sm bg-card cursor-pointer hover:bg-secondary transition-all"
          onClick={() => navigate('/')}
        >
          <CardContent className="p-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 rounded-full flex items-center justify-center shrink-0">
                <WalletIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm text-[#9F9FA9]">{t('monthBalance')}</p>
                <p className="font-bold text-[#50A2FF]">
                  <AnimatedNumber value={statementBalance} formatter={formatCurrency} />
                </p>
                {isSingleMonthSelected && (
                  <button
                    type="button"
                    onClick={handleOpenOpeningBalanceModal}
                    className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-primary transition-colors text-left"
                    title="Configurar Saldo Inicial (Saldo Anterior)"
                  >
                    <Edit2 className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      {currentOpeningEntry
                        ? `Saldo inicial: ${formatCurrency(openingBalance)}`
                        : 'Definir saldo inicial'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
        <Card 
          className="rounded-2xl border border-transparent hover:border-primary/50 hover:shadow-lg hover:shadow-primary/20 shadow-sm bg-card cursor-pointer hover:bg-secondary transition-all"
          onClick={() => navigate('/incomes')}
        >
          <CardContent className="p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-[#01bfa5]/10 dark:bg-[#01bfa5]/20 text-[#01bfa5] rounded-full flex items-center justify-center">
                <ArrowUpRight className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm text-zinc-400">{t('incomes')}</p>
                <p className="font-bold text-[#01bfa5]">
                  <AnimatedNumber value={totalIncome} formatter={formatCurrency} />
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card 
          className="rounded-2xl border border-transparent hover:border-primary/50 hover:shadow-lg hover:shadow-primary/20 shadow-sm bg-card cursor-pointer hover:bg-secondary transition-all"
          onClick={() => navigate('/expenses')}
        >
          <CardContent className="p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-[#ee5350]/10 dark:bg-[#ee5350]/20 text-[#ee5350] rounded-full flex items-center justify-center">
                <ArrowDownRight className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm text-zinc-400">{t('expenses')}</p>
                <p className="font-bold text-[#ee5350]">
                  <AnimatedNumber value={totalExpense} formatter={formatCurrency} />
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card 
          className="rounded-2xl border border-transparent hover:border-primary/50 hover:shadow-lg hover:shadow-primary/20 shadow-sm bg-card cursor-pointer hover:bg-secondary transition-all"
          onClick={() => navigate('/reports')}
        >
          <CardContent className="p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-purple-100 dark:bg-purple-500/20 text-purple-600 dark:text-purple-400 rounded-full flex items-center justify-center">
                <ScaleIcon className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm text-zinc-400">{t('monthlyBalance')}</p>
                <p className="font-bold text-purple-400">
                  <AnimatedNumber value={balance} formatter={formatCurrency} />
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      </div>
      )}

      <Card className="rounded-2xl border-none shadow-sm bg-white dark:bg-[#2C2C2E] md:flex-1 md:min-h-0 md:flex md:flex-col">
        {/* Mobile List View */}
        <div className="md:hidden p-4 space-y-6">
          {filteredTransactions.map((t, index) => {
            const prevT = filteredTransactions[index - 1];
            const isNewDate = !prevT || prevT.date !== t.date;
            const category = getCategory(t.categoryId);
            const Icon = category ? iconMap[category.icon || 'tag'] || Tag : Tag;
            
            return (
              <React.Fragment key={t.id}>
                {isNewDate && (
                  <h3 className="font-bold text-lg text-zinc-900 dark:text-zinc-100 mb-2 flex items-center justify-between">
                    <span>
                      {format(parseISO(t.date), "EEEE, dd", { locale: ptBR }).split('-')[0].charAt(0).toUpperCase() + format(parseISO(t.date), "EEEE, dd", { locale: ptBR }).split('-')[0].slice(1)}
                    </span>
                    <span className="text-sm font-medium text-zinc-500">
                      <AnimatedNumber value={dailyBalances[t.date] || 0} formatter={formatCurrency} />
                    </span>
                  </h3>
                )}
                <div 
                  className={cn(
                    "flex items-center gap-4 p-4 bg-white dark:bg-[#2C2C2E] rounded-2xl border mb-4 transition-all",
                    selectedTransactionIds.includes(t.id) ? "border-purple-500 bg-purple-50 dark:bg-purple-900/10" : "border-zinc-100 dark:border-[#2C2C2E]"
                  )}
                  onClick={() => {
                    if (isSelectionMode) {
                      toggleSelection(t.id, { stopPropagation: () => {} } as any);
                    } else {
                      setSelectedTransaction({ ...t, category });
                    }
                  }}
                >
                  {isSelectionMode && (
                    <div className="flex items-center justify-center shrink-0">
                      <input 
                        type="checkbox" 
                        className="rounded border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-purple-600 focus:ring-purple-500 w-5 h-5"
                        checked={selectedTransactionIds.includes(t.id)}
                        onChange={(e) => {
                          e.stopPropagation();
                          toggleSelection(t.id, e as any);
                        }}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </div>
                  )}
                  <div className={cn("w-12 h-12 rounded-full flex items-center justify-center shrink-0", t.type === 'income' ? 'bg-[#01bfa5]/10 text-[#01bfa5]' : 'bg-[#ee5350]/10 text-[#ee5350]')}>
                    <Icon className="w-6 h-6" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-zinc-900 dark:text-zinc-100 truncate">{t.description}</p>
                    <p className="text-sm text-zinc-500">{category?.name || 'Sem categoria'} | {t.type === 'income' ? 'Receita' : 'Despesa'}</p>
                  </div>
                  <div className="flex flex-col items-end gap-2 shrink-0">
                    <p className={cn("text-sm", t.type === 'income' ? 'text-[#01bfa5]' : 'text-[#ee5350]')}>
                      {t.type === 'income' ? '+' : '-'} {formatCurrency(t.amount)}
                    </p>
                    <div className="flex items-center gap-2">
                      {t.status === 'paid' && <CheckCircle2 className="w-5 h-5 text-[#01bfa5]" />}
                      <DropdownMenu>
                        <DropdownMenuTrigger render={
                          <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full" onClick={(e) => e.stopPropagation()}>
                            <MoreVertical className="w-4 h-4 text-zinc-500" />
                          </Button>
                        } />
                        <DropdownMenuContent align="end" className="bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800">
                          <DropdownMenuItem onClick={(e) => {
                            e.stopPropagation();
                            setIsSelectionMode(true);
                            setSelectedTransactionIds([t.id]);
                          }} className="gap-2">
                            <CheckCircle2 className="w-4 h-4 text-purple-500" />
                            Selecionar para excluir
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handleToggleStatus(t.id, t.status, e); }} className="gap-2">
                            {t.status === 'paid' ? <Circle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                            Marcar como {t.status === 'paid' ? 'Pendente' : 'Pago'}
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handleToggleIgnore(t.id, e); }} className="gap-2">
                            <EyeOff className="w-4 h-4" />
                            {t.ignored ? 'Considerar' : 'Ignorar'}
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handleDelete(t.id, e); }} className="gap-2 text-red-500 focus:text-red-500">
                            <Trash2 className="w-4 h-4" />
                            Excluir
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                </div>
              </React.Fragment>
            );
          })}
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto md:overflow-auto md:flex-1">
          <table className="w-full text-sm text-left border-separate border-spacing-0">
            <thead className="text-xs text-zinc-500 dark:text-zinc-400 uppercase bg-zinc-50 dark:bg-[#3A3A3C] border-b border-zinc-200 dark:border-zinc-800 md:sticky md:top-0 z-20">
              <tr>
                {isSelectionMode && (
                  <th className="px-6 py-4 font-medium w-12">
                    <div className="flex items-center justify-center">
                      <input 
                        type="checkbox" 
                        className="rounded border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-purple-600 focus:ring-purple-500"
                        checked={selectedTransactionIds.length === filteredTransactions.length && filteredTransactions.length > 0}
                        onChange={toggleAllSelection}
                      />
                    </div>
                  </th>
                )}
                <th 
                  className="px-6 py-4 font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors text-center"
                  onClick={() => handleSort('status')}
                >
                  <div className="flex items-center justify-center gap-1">
                    {t('status')}
                    {sortBy === 'status' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-50" />}
                  </div>
                </th>
                <th 
                  className="px-6 py-4 font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors text-center"
                  onClick={() => handleSort('date')}
                >
                  <div className="flex items-center justify-center gap-1">
                    {t('date')}
                    {sortBy === 'date' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-50" />}
                  </div>
                </th>
                <th 
                  className="px-6 py-4 font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors text-center"
                  onClick={() => handleSort('description')}
                >
                  <div className="flex items-center justify-center gap-1">
                    {t('description')}
                    {sortBy === 'description' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-50" />}
                  </div>
                </th>
                <th 
                  className="px-6 py-4 font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors text-center"
                  onClick={() => handleSort('category')}
                >
                  <div className="flex items-center justify-center gap-1">
                    {t('category')}
                    {sortBy === 'category' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-50" />}
                  </div>
                </th>
                <th 
                  className="px-6 py-4 font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors text-center"
                  onClick={() => handleSort('amount')}
                >
                  <div className="flex items-center justify-center gap-1">
                    {sortBy === 'amount' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-50" />}
                    {t('value')}
                  </div>
                </th>
                <th className="px-6 py-4 font-medium text-center">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {filteredTransactions.map((t, index) => {
                const category = getCategory(t.categoryId);
                const nextT = filteredTransactions[index + 1];
                const isLastOfDate = !nextT || nextT.date !== t.date;
                return (
                  <React.Fragment key={t.id}>
                    <tr 
                      className={cn(
                        "transition-colors cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-900/50",
                        selectedTransactionIds.includes(t.id) && "bg-purple-50 dark:bg-purple-900/20"
                      )}
                      onClick={() => {
                        if (isSelectionMode) {
                          toggleSelection(t.id, { stopPropagation: () => {} } as any);
                        } else {
                          setSelectedTransaction({ ...t, category });
                        }
                      }}
                    >
                      {isSelectionMode && (
                        <td className="px-6 py-4" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-center">
                            <input 
                              type="checkbox" 
                              className="rounded border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-purple-600 focus:ring-purple-500"
                              checked={selectedTransactionIds.includes(t.id)}
                              onChange={(e) => {
                                e.stopPropagation();
                                toggleSelection(t.id, e as any);
                              }}
                            />
                          </div>
                        </td>
                      )}
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <button 
                            onClick={(e) => handleToggleStatus(t.id, t.status, e)}
                            className="focus:outline-none"
                            title={t.status === 'paid' ? 'Marcar como Pendente' : 'Marcar como Pago'}
                          >
                            {t.status === 'paid' ? (
                              <CheckCircle2 className="w-5 h-5 text-[#01bfa5]" />
                            ) : (
                              <Circle className="w-5 h-5 text-zinc-300 dark:text-zinc-600" />
                            )}
                          </button>
                          <TooltipProvider>
                            <UITooltip>
                              <TooltipTrigger>
                                <span 
                                  className={cn(
                                    "flex items-center justify-center p-1.5 rounded-md transition-all cursor-pointer border",
                                    t.ignored 
                                      ? "bg-amber-500/10 border-amber-500/30 text-amber-500 hover:bg-amber-500/20 shadow-sm shadow-amber-500/10" 
                                      : "bg-transparent border-transparent text-zinc-300 dark:text-zinc-600 hover:text-zinc-500 dark:hover:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                                  )}
                                  onClick={(e) => { e.stopPropagation(); updateTransaction(t.id, { ignored: !t.ignored }); }}
                                >
                                  <FileX className="w-[18px] h-[18px]" />
                                </span>
                              </TooltipTrigger>
                              <TooltipContent className="max-w-[280px] bg-zinc-900 text-white border-zinc-800 text-xs p-3 relative z-50">
                                {t.ignored ? (
                                  <p>Restaurar transação ignorada. Ao desativar, ela voltará a ser exibida nos seus totais.</p>
                                ) : (
                                  <p>Ignorar transação. Ao ativar essa funcionalidade, sua transação não será exibida ou considerada em seus totais de despesas e receitas, gráficos, desempenho e planejamento mensal. Não se preocupe, você poderá desativá-la quando quiser.</p>
                                )}
                              </TooltipContent>
                            </UITooltip>
                          </TooltipProvider>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-zinc-500 dark:text-zinc-400">
                        {format(parseISO(t.date), "dd/MM/yyyy")}
                      </td>
                      <td className="px-6 py-4">
                        <div className="font-medium text-zinc-900 dark:text-zinc-100 mb-1">
                          {t.description}
                        </div>
                        {t.tags && t.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {t.tags.map(tagId => {
                              const tag = getTag(tagId);
                              if (!tag) return null;
                              const Icon = iconMap[tag.icon || 'tag'] || Tag;
                              return (
                            <div key={tag.id} className="inline-flex items-center gap-1.5 mr-2">
                              <div 
                                className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 shadow-sm"
                                style={{ backgroundColor: tag.color }}
                              >
                                <Icon className="w-3.5 h-3.5 text-white" />
                              </div>
                              <span className="text-sm text-zinc-900 dark:text-white tracking-wide">
                                {tag.name}
                              </span>
                            </div>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4" onClick={(e) => e.stopPropagation()}>
                        <InlineCategorySelect
                          transactionId={t.id}
                          categoryId={t.categoryId}
                          type={t.type}
                        />
                      </td>
                      <td className={`px-6 py-4 text-right font-medium whitespace-nowrap ${t.type === 'income' ? 'text-[#01bfa5]' : 'text-[#ee5350]'}`}>
                        {t.type === 'income' ? '+' : '-'} {formatCurrency(t.amount)}
                      </td>
                      <td className="px-6 py-4 text-center">
                        <DropdownMenu>
                          <DropdownMenuTrigger onClick={(e) => e.stopPropagation()} title="Mais opções" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none hover:bg-muted hover:text-foreground">
                            <MoreVertical className="w-4 h-4 text-zinc-400" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem onClick={(e) => {
                              e.stopPropagation();
                              setIsSelectionMode(true);
                              setSelectedTransactionIds([t.id]);
                            }} className="flex items-center gap-2 cursor-pointer">
                              <CheckCircle2 className="w-4 h-4 text-purple-500" />
                              Selecionar para excluir
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={(e) => {
                              e.stopPropagation();
                              setEditingTransactionId(t.id);
                              setIsNewDialogOpen(true);
                            }} className="flex items-center gap-2 cursor-pointer">
                              <Edit2 className="w-4 h-4 text-zinc-500" />
                              Editar
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={(e) => {
                              e.stopPropagation();
                              handleToggleStatus(t.id, t.status, e as any);
                            }} className="flex items-center gap-2 cursor-pointer">
                              {t.status === 'paid' ? <Circle className="w-4 h-4 text-zinc-500" /> : <CheckCircle2 className="w-4 h-4 text-[#01bfa5]" />}
                              Marcar como {t.status === 'paid' ? 'Pendente' : 'Pago'}
                            </DropdownMenuItem>
                            <DropdownMenuItem className="text-red-600 flex items-center gap-2 cursor-pointer" onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(t.id, e as any);
                            }}>
                              <Trash2 className="w-4 h-4 text-red-600" />
                              Excluir
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                    {isLastOfDate && (
                      <tr className="bg-[#2C2C2E] border-b border-zinc-700/50">
                        <td colSpan={isSelectionMode ? 5 : 4} className="px-4 py-2.5 text-center">
                          <div className="inline-flex items-center justify-center bg-[#3A3A3C] text-zinc-300 px-6 py-2 rounded-full text-xs font-medium">
                            Saldo do Final do Dia
                            <span className="text-[#50A2FF] ml-2">
                              <AnimatedNumber value={dailyBalances[t.date]} formatter={formatCurrency} />
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {filteredTransactions.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-zinc-500">
                    {t('noTransactionsFound')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Dialog open={!!selectedTransaction} onOpenChange={(open) => !open && setSelectedTransaction(null)}>
        <DialogContent className="sm:max-w-[425px] bg-white dark:bg-[#393943] border-zinc-200 dark:border-zinc-800 p-0 overflow-hidden flex flex-col max-h-[90vh]">
          <DialogHeader className="p-6 pb-2">
            <DialogTitle className="text-zinc-900 dark:text-white">{t('transactionDetails')}</DialogTitle>
          </DialogHeader>
          
          {selectedTransaction && (
            <>
              <div className="flex-1 overflow-y-auto px-6 py-4 space-y-6 custom-scrollbar">
                <div className="flex flex-col items-center justify-center gap-2">
                  <div className={`w-16 h-16 rounded-full flex items-center justify-center ${selectedTransaction.type === 'income' ? 'bg-[#01bfa5]/10 text-[#01bfa5] dark:bg-[#01bfa5]/20' : 'bg-[#ee5350]/10 text-[#ee5350] dark:bg-[#ee5350]/20'}`}>
                    {selectedTransaction.type === 'income' ? <ArrowUpRight className="w-8 h-8" /> : <ArrowDownRight className="w-8 h-8" />}
                  </div>
                  <h2 className={`text-2xl font-bold whitespace-nowrap ${selectedTransaction.type === 'income' ? 'text-[#01bfa5]' : 'text-[#ee5350]'}`}>
                    {selectedTransaction.type === 'income' ? '+' : '-'} {formatCurrency(selectedTransaction.amount)}
                  </h2>
                  <p className="text-zinc-500 dark:text-zinc-400 font-medium text-center">{selectedTransaction.description}</p>
                </div>

                <div className="space-y-4 bg-zinc-50 dark:bg-[#1C1C1E] p-4 rounded-xl border border-zinc-100 dark:border-zinc-800">
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-zinc-500 dark:text-zinc-400">{t('date')}</span>
                    <span className="font-medium text-zinc-900 dark:text-white">{format(parseISO(selectedTransaction.date), "dd 'de' MMMM 'de' yyyy", { locale: userSettings.language === 'en' ? enUS : userSettings.language === 'es' ? es : ptBR })}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-zinc-500 dark:text-zinc-400">{t('category')}</span>
                    <CategoryBadge category={selectedTransaction.category} />
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-zinc-500 dark:text-zinc-400">{t('status')}</span>
                    <span className="font-medium text-zinc-900 dark:text-white">
                      {selectedTransaction.status === 'paid' ? t('paid') : t('pending')}
                    </span>
                  </div>
                  {selectedTransaction.isFixed && (
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-zinc-500 dark:text-zinc-400">Tipo</span>
                      <span className="font-medium text-zinc-900 dark:text-white">{t('fixedTransaction')}</span>
                    </div>
                  )}
                  {selectedTransaction.observation && (
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-zinc-500 dark:text-zinc-400">Observação</span>
                      <span className="font-medium text-zinc-900 dark:text-white text-sm text-right break-words max-w-[60%]">{selectedTransaction.observation}</span>
                    </div>
                  )}
                  {selectedTransaction.tags && selectedTransaction.tags.length > 0 && (
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-zinc-500 dark:text-zinc-400">Tags</span>
                      <div className="flex flex-wrap gap-2 justify-end">
                        {selectedTransaction.tags.map(tagId => {
                          const tag = getTag(tagId);
                          if (!tag) return null;
                          const Icon = iconMap[tag.icon || 'tag'] || Tag;
                          return (
                            <div key={tag.id} className="flex items-center gap-2 ml-1">
                              <div 
                                className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 shadow-sm"
                                style={{ backgroundColor: tag.color }}
                              >
                                <Icon className="w-3.5 h-3.5 text-white" />
                              </div>
                              <span className="text-sm font-bold text-zinc-800 dark:text-white" style={{ textShadow: '0 1px 2px rgba(0,0,0,0.1)' }}>
                                {tag.name}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {(() => {
                  if (!selectedTransaction?.description) return null;
                  const searchDesc = selectedTransaction.description.trim().toLowerCase();
                  // Get more history for the chart
                  const fullHistory = transactions.filter(t => 
                    t.description && 
                    t.description.trim().toLowerCase() === searchDesc
                  ).sort((a,b) => new Date(a.date).getTime() - new Date(b.date).getTime());
                  
                  const historyForList = [...fullHistory].reverse().filter(t => t.id !== selectedTransaction.id).slice(0, 3);
                  
                  if (fullHistory.length > 1) {
                    // Gera o intervalo dos últimos 12 meses (11 anteriores + atual)
                    const endRange = new Date();
                    const startRange = subMonths(endRange, 11);
                    const monthsInterval = eachMonthOfInterval({ start: startRange, end: endRange });

                    // Agrupa transações por mês/ano
                    const monthlyGroups = fullHistory.reduce((acc, h) => {
                      const monthKey = format(parseISO(h.date), 'yyyy-MM');
                      acc[monthKey] = (acc[monthKey] || 0) + h.amount;
                      return acc;
                    }, {} as Record<string, number>);

                    // Mapeia o intervalo fixo para os dados do gráfico, garantindo continuidade e zeros
                    const chartData = monthsInterval.map(monthDate => {
                      const monthKey = format(monthDate, 'yyyy-MM');
                      return {
                        date: format(monthDate, 'MMM', { locale: ptBR }),
                        amount: monthlyGroups[monthKey] || 0,
                        fullMonth: monthKey
                      };
                    });

                    return (
                      <div className="space-y-4">
                        <div className="flex justify-between items-center gap-4">
                          <h4 className="text-sm font-semibold text-zinc-900 dark:text-white truncate flex-1" title={selectedTransaction.description}>
                            Histórico de "{selectedTransaction.description}"
                          </h4>
                          {fullHistory.length > 2 && (
                            <span className="text-[10px] bg-purple-100 text-purple-600 dark:bg-purple-900/30 dark:text-purple-400 px-2 py-0.5 rounded-full font-bold uppercase tracking-wider shrink-0">
                              Evolução
                            </span>
                          )}
                        </div>

                        {fullHistory.length > 2 && (
                          <div className="h-[100px] w-full mt-2">
                            <ResponsiveContainer width="100%" height="100%">
                              <BarChart data={chartData}>
                                <defs>
                                  <linearGradient id="barGradient" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#8b5cf6" stopOpacity={0.8}/>
                                    <stop offset="100%" stopColor="#8b5cf6" stopOpacity={0.3}/>
                                  </linearGradient>
                                </defs>
                                <XAxis 
                                  dataKey="date" 
                                  axisLine={false} 
                                  tickLine={false} 
                                  tick={{ fontSize: 10, fill: '#9F9FA9' }}
                                  dy={10}
                                />
                                <RechartsTooltip 
                                  cursor={{ fill: 'transparent' }}
                                  content={({ active, payload }) => {
                                    if (active && payload && payload.length) {
                                      return (
                                        <div className="bg-white dark:bg-zinc-800 p-2 border border-zinc-200 dark:border-zinc-700 rounded-lg shadow-xl text-xs">
                                          <p className="font-bold">{formatCurrency(payload[0].value as number)}</p>
                                          <p className="text-zinc-500">{payload[0].payload.date}</p>
                                        </div>
                                      );
                                    }
                                    return null;
                                  }}
                                />
                                <Bar 
                                  dataKey="amount" 
                                  fill="url(#barGradient)"
                                  radius={[4, 4, 0, 0]}
                                  barSize={25}
                                  isAnimationActive={true}
                                  animationDuration={1500}
                                />
                              </BarChart>
                            </ResponsiveContainer>
                          </div>
                        )}
                        
                        {historyForList.length > 0 && (
                          <div className="space-y-2 max-h-[120px] overflow-y-auto pr-1 custom-scrollbar">
                            {historyForList.map(ht => {
                              const diff = selectedTransaction.amount - ht.amount;
                              const perc = ht.amount > 0 ? (diff / ht.amount) * 100 : 0;
                              return (
                                <div key={ht.id} className="flex justify-between items-center bg-zinc-50 dark:bg-zinc-950 p-2 rounded-lg border border-zinc-100 dark:border-zinc-800 hover:border-purple-200 dark:hover:border-purple-900/50 transition-colors">
                                  <span className="text-xs text-zinc-500">{format(parseISO(ht.date), "dd/MM/yyyy")}</span>
                                  <div className="flex items-center gap-2">
                                    <span className={`text-xs font-semibold ${diff > 0 ? 'text-red-500' : diff < 0 ? 'text-green-500' : 'text-zinc-500'}`}>
                                      {diff > 0 ? '+' : ''}{diff !== 0 ? `${perc.toFixed(1)}%` : '='}
                                    </span>
                                    <span className="text-sm font-medium">{formatCurrency(ht.amount)}</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  }
                  return null;
                })()}
              </div>

              <DialogFooter className="p-6 pt-2 border-t border-zinc-100 dark:border-zinc-800 flex flex-row gap-3">
                <Button variant="outline" className="flex-1" onClick={() => setSelectedTransaction(null)}>
                  {t('close')}
                </Button>
                <Button 
                  className="flex-1 bg-purple-600 hover:bg-purple-700 text-white"
                  onClick={() => {
                    setEditingTransactionId(selectedTransaction.id);
                    setIsNewDialogOpen(true);
                    setSelectedTransaction(null);
                  }}
                >
                  {t('edit')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      
      <MonthPicker 
        open={isMonthPickerOpen} 
        onOpenChange={setIsMonthPickerOpen} 
        selectedDate={selectedDate} 
        onSelect={setSelectedDate} 
      />

      <Dialog open={!!transactionToDelete} onOpenChange={() => setTransactionToDelete(null)}>
        <DialogContent className="bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-zinc-900 dark:text-white">
              <Trash2 className="w-5 h-5 text-red-500" />
              Confirmar exclusão
            </DialogTitle>
            <DialogDescription className="text-zinc-500 dark:text-zinc-400">
              {transactionToDelete?.isFixed || transactionToDelete?.groupId ? 
                'Como você deseja excluir esta transação fixa?' : 
                'Tem certeza que deseja excluir esta transação?'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col sm:flex-row gap-2">
            {transactionToDelete?.isFixed || transactionToDelete?.groupId ? (
              <>
                <Button variant="outline" onClick={() => confirmDelete('single')} className="flex-1">
                  Apenas esta
                </Button>
                <Button variant="outline" onClick={() => confirmDelete('future')} className="flex-1">
                  Esta e futuras
                </Button>
                <Button variant="destructive" onClick={() => confirmDelete('all')} className="flex-1">
                  Toda a série
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => setTransactionToDelete(null)} className="flex-1">
                  Cancelar
                </Button>
                <Button variant="destructive" onClick={() => confirmDelete('single')} className="flex-1">
                  Excluir
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TransactionMenuOverlay 
        isOpen={isMenuOpen} 
        onClose={() => setIsMenuOpen(false)} 
        onSelect={handleMenuSelect} 
      />

      <Dialog open={isOpeningBalanceDialogOpen} onOpenChange={setIsOpeningBalanceDialogOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>Saldo Inicial do Mês</DialogTitle>
            <DialogDescription>
              Informe o saldo vindo do mês anterior para {format(filters.startDate, 'MMMM yyyy', { locale: ptBR })}. Ele soma no extrato e no PDF sem alterar seus gráficos de receitas ou despesas.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-500">Valor do Saldo Inicial</label>
              <Input
                type="number"
                step="0.01"
                value={openingBalanceAmountInput}
                onChange={(e) => setOpeningBalanceAmountInput(e.target.value)}
                placeholder="Ex: 2500.00"
              />
            </div>

            {(() => {
              const previewOpening = parseFloat(openingBalanceAmountInput.replace(',', '.')) || 0;
              const previewFinal = previewOpening + balance;
              return (
                <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Saldo Inicial:</span>
                    <span className="font-medium">{formatCurrency(previewOpening)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">(+) Receitas do mês:</span>
                    <span className="font-medium text-[#01bfa5]">{formatCurrency(totalIncome)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">(-) Despesas do mês:</span>
                    <span className="font-medium text-[#ee5350]">{formatCurrency(totalExpense)}</span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-zinc-200 dark:border-zinc-800 font-bold text-sm">
                    <span>(=) Saldo Final do Extrato:</span>
                    <span className="text-[#50A2FF]">{formatCurrency(previewFinal)}</span>
                  </div>
                </div>
              );
            })()}

            {legacyOpeningBalanceTransactions.length > 0 && (
              <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-purple-700 dark:text-purple-300">
                  <Sparkles className="w-4 h-4 shrink-0 text-primary" />
                  <span>{legacyOpeningBalanceTransactions.length} lançamento(s) antigo(s) de Saldo Anterior detectado(s).</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-primary shrink-0"
                  onClick={() => {
                    setIsOpeningBalanceDialogOpen(false);
                    setIsCleanupOpen(true);
                  }}
                >
                  Limpar / Migrar
                </Button>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:justify-between">
            {currentOpeningEntry ? (
              <Button type="button" variant="ghost" onClick={handleClearOpeningBalance} className="text-red-500 hover:text-red-600 gap-1.5">
                <RotateCcw className="w-3.5 h-3.5" />
                Remover
              </Button>
            ) : <div />}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => setIsOpeningBalanceDialogOpen(false)}>
                Cancelar
              </Button>
              <Button type="button" onClick={handleSaveOpeningBalance}>
                Salvar
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <OpeningBalanceCleanupDialog open={isCleanupOpen} onOpenChange={setIsCleanupOpen} />

      {pdfExportProgress.active && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-6 right-4 left-4 sm:left-auto sm:w-[390px] z-50 rounded-2xl bg-white/95 dark:bg-[#2c2c2e]/95 backdrop-blur-xl border border-zinc-200/90 dark:border-zinc-700/80 shadow-2xl p-4 space-y-3 animate-in fade-in slide-in-from-bottom-4 duration-300"
        >
          <div className="flex items-center gap-3">
            <div
              className={cn(
                "w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border transition-colors duration-300",
                pdfExportProgress.stage === 'done'
                  ? "bg-[#01bfa5]/15 border-[#01bfa5]/30 text-[#01bfa5]"
                  : "bg-gradient-to-br from-[#8B5CF6]/15 via-[#50A2FF]/15 to-[#01bfa5]/15 border-[#8B5CF6]/25 text-[#8B5CF6] dark:text-[#a78bfa]"
              )}
            >
              {pdfExportProgress.stage === 'done' ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <Sparkles className="w-5 h-5 animate-pulse" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                  {pdfExportProgress.stage === 'done' ? 'Relatório PDF pronto!' : 'Gerando Relatório Dindin'}
                </p>
                <span
                  className={cn(
                    "text-xs font-bold tabular-nums shrink-0 transition-colors duration-300",
                    pdfExportProgress.stage === 'done'
                      ? "text-[#01bfa5]"
                      : "text-[#8B5CF6] dark:text-[#a78bfa]"
                  )}
                >
                  {pdfExportProgress.percent}%
                </span>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                {pdfExportProgress.stepLabel}
              </p>
            </div>
          </div>

          <div className="h-2.5 w-full rounded-full bg-zinc-100 dark:bg-zinc-800/90 overflow-hidden p-0.5 border border-zinc-200/70 dark:border-zinc-700/60">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-500 ease-out relative overflow-hidden",
                pdfExportProgress.stage === 'done'
                  ? "bg-gradient-to-r from-[#01bfa5] to-[#10b981]"
                  : "bg-gradient-to-r from-[#8B5CF6] via-[#50A2FF] to-[#01bfa5]"
              )}
              style={{ width: `${pdfExportProgress.percent}%` }}
            >
              {pdfExportProgress.stage !== 'done' && (
                <div className="absolute inset-0 bg-white/25 animate-pulse" />
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] font-medium pt-0.5">
            {[
              { key: 'cover', label: 'Capa', min: 20, doneAt: 45 },
              { key: 'table', label: 'Tabela', min: 45, doneAt: 56 },
              { key: 'charts', label: 'Gráficos', min: 56, doneAt: 94 },
              { key: 'done', label: 'PDF', min: 94, doneAt: 100 },
            ].map((step) => {
              const isCompleted = pdfExportProgress.percent >= step.doneAt || pdfExportProgress.stage === 'done';
              const isCurrent = !isCompleted && pdfExportProgress.percent >= step.min;
              return (
                <div key={step.key} className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      "w-2 h-2 rounded-full transition-all duration-300",
                      isCompleted
                        ? "bg-[#01bfa5]"
                        : isCurrent
                        ? "bg-[#8B5CF6] ring-4 ring-[#8B5CF6]/20 animate-pulse"
                        : "bg-zinc-300 dark:bg-zinc-600"
                    )}
                  />
                  <span
                    className={cn(
                      "transition-colors duration-300",
                      isCompleted
                        ? "text-zinc-700 dark:text-zinc-200"
                        : isCurrent
                        ? "text-[#8B5CF6] dark:text-[#a78bfa] font-semibold"
                        : "text-zinc-400 dark:text-zinc-500"
                    )}
                  >
                    {step.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Container Oculto para exportação PDF */}
      <div 
        id="pdf-report-root"
        style={{ 
          position: 'fixed',
          top: '0px',
          left: '-12000px',
          width: '1100px', 
          opacity: 1,
          pointerEvents: 'none',
          zIndex: -9999
        }}
      >
        <PdfExecutiveCover
          logoSrc={pdfLogoBase64}
          profileName={userSettings.userName?.trim() || auth.currentUser?.displayName || 'Dindin User'}
          periodLabel={
            isSameMonth(filters.startDate, filters.endDate)
              ? format(filters.startDate, 'MMMM yyyy', {
                  locale: userSettings.language === 'en' ? enUS : userSettings.language === 'es' ? es : ptBR,
                })
              : `${format(filters.startDate, 'dd/MM/yyyy')} a ${format(filters.endDate, 'dd/MM/yyyy')}`
          }
          generatedAt={pdfGeneratedAt}
          transactions={filteredTransactions}
          categories={categories}
          currencyFormatter={currencyFormatter}
          openingEntry={currentOpeningEntry}
        />
        <div 
          id="pdf-report-charts" 
          style={{ 
            width: '1100px',
            backgroundColor: '#f8fafc',
            color: '#18181b',
            position: 'relative',
            padding: '40px'
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '48px' }}>
            {(expensesData.length > 0 || incomesData.length > 0 || tagsExpensesData.length > 0 || tagsIncomesData.length > 0) ? (
              <>
                {/* 1. Balanço Mensal (Receitas x Despesas) */}
                {(pdfTotalIncome > 0 || pdfTotalExpense > 0) && (
                  <div data-pdf-chart-card="true" style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', padding: '28px', borderRadius: '16px', display: 'flex', gap: '40px', alignItems: 'center' }}>
                    <div style={{ width: '380px', height: '310px', flexShrink: 0 }}>
                      <BarChart
                        width={380}
                        height={310}
                        data={[
                          { name: 'Receitas', value: pdfTotalIncome, color: '#01bfa5' },
                          { name: 'Despesas', value: pdfTotalExpense, color: '#ee5350' },
                        ]}
                        margin={{ top: 18, right: 20, left: 10, bottom: 10 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" vertical={false} />
                        <XAxis dataKey="name" stroke="#52525b" fontSize={12} tickLine={false} axisLine={false} />
                        <YAxis
                          stroke="#52525b"
                          fontSize={11}
                          tickLine={false}
                          axisLine={false}
                          tickFormatter={(value) => currencyFormatter.format(value)}
                          width={82}
                        />
                        <Bar dataKey="value" radius={[8, 8, 0, 0]} barSize={58} isAnimationActive={false}>
                          <Cell fill="#01bfa5" />
                          <Cell fill="#ee5350" />
                        </Bar>
                      </BarChart>
                    </div>
                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '14px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                        <h3 style={{ fontSize: '19px', fontWeight: 'bold', color: '#18181b', margin: 0 }}>Balanço Mensal</h3>
                        <span style={{ fontSize: '12px', color: '#71717a' }}>Receitas × Despesas</span>
                      </div>

                      {currentOpeningEntry && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderRadius: '10px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0' }}>
                          <span style={{ fontSize: '14px', fontWeight: 600, color: '#475569' }}>Saldo Inicial do Mês</span>
                          <span style={{ fontSize: '15px', fontWeight: 700, color: '#0f172a' }}>{currencyFormatter.format(openingBalance)}</span>
                        </div>
                      )}

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderRadius: '10px', backgroundColor: '#f0fdfa', border: '1px solid #ccfbf1' }}>
                        <span style={{ fontSize: '14px', fontWeight: 600, color: '#0f766e' }}>Total de Receitas</span>
                        <span style={{ fontSize: '15px', fontWeight: 700, color: '#01bfa5' }}>{currencyFormatter.format(pdfTotalIncome)}</span>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderRadius: '10px', backgroundColor: '#fef2f2', border: '1px solid #fee2e2' }}>
                        <span style={{ fontSize: '14px', fontWeight: 600, color: '#b91c1c' }}>Total de Despesas</span>
                        <span style={{ fontSize: '15px', fontWeight: 700, color: '#ee5350' }}>{currencyFormatter.format(pdfTotalExpense)}</span>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 14px', borderRadius: '10px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0' }}>
                        <span style={{ fontSize: '14px', fontWeight: 700, color: '#18181b' }}>
                          {currentOpeningEntry ? 'Saldo Final do Extrato' : 'Balanço do Período'}
                        </span>
                        <span style={{ fontSize: '16px', fontWeight: 800, color: (currentOpeningEntry ? openingBalance + pdfPeriodBalance : pdfPeriodBalance) >= 0 ? '#01bfa5' : '#ee5350' }}>
                          {currencyFormatter.format(currentOpeningEntry ? openingBalance + pdfPeriodBalance : pdfPeriodBalance)}
                        </span>
                      </div>

                      {pdfTotalIncome > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', color: '#64748b', paddingTop: '2px' }}>
                          <span>Comprometimento da receita: {((pdfTotalExpense / pdfTotalIncome) * 100).toFixed(1)}%</span>
                          {currentOpeningEntry && (
                            <span>Balanço sem saldo inicial: {currencyFormatter.format(pdfPeriodBalance)}</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 2. Despesas, Receitas e Tags (Pizza <= 5 itens | Barras Horizontais > 5 itens, igual ao sistema Dindin) */}
                {[
                  {
                    key: 'expenses-cat',
                    title: 'Despesas Por Categorias',
                    subtitle: 'Distribuição de saídas por categoria',
                    data: expensesData,
                    total: expensesData.reduce((acc: number, item: any) => acc + item.value, 0),
                    valueColor: '#ee5350',
                  },
                  {
                    key: 'incomes-cat',
                    title: 'Receitas Por Categorias',
                    subtitle: 'Distribuição de entradas por categoria',
                    data: incomesData,
                    total: incomesData.reduce((acc: number, item: any) => acc + item.value, 0),
                    valueColor: '#01bfa5',
                  },
                  {
                    key: 'expenses-tags',
                    title: 'Despesas Por Tags',
                    subtitle: 'Distribuição de saídas por etiqueta',
                    data: tagsExpensesData,
                    total: tagsExpensesData.reduce((acc: number, item: any) => acc + item.value, 0),
                    valueColor: '#ee5350',
                  },
                  {
                    key: 'incomes-tags',
                    title: 'Receitas Por Tags',
                    subtitle: 'Distribuição de entradas por etiqueta',
                    data: tagsIncomesData,
                    total: tagsIncomesData.reduce((acc: number, item: any) => acc + item.value, 0),
                    valueColor: '#01bfa5',
                  },
                ]
                  .filter((section) => section.data.length > 0)
                  .map((section) => {
                    const useBarChart = section.data.length > 5;
                    const compact = section.data.length > 7;
                    const superCompact = section.data.length > 11;
                    const barHeight = Math.max(300, Math.min(520, section.data.length * (superCompact ? 28 : 38)));

                    return (
                      <div
                        key={section.key}
                        data-pdf-chart-card="true"
                        style={{
                          backgroundColor: '#ffffff',
                          border: '1px solid #e2e8f0',
                          padding: '28px',
                          borderRadius: '16px',
                          display: 'flex',
                          gap: '40px',
                          alignItems: 'center',
                        }}
                      >
                        {useBarChart ? (
                          <div style={{ width: '380px', height: `${barHeight}px`, flexShrink: 0 }}>
                            <BarChart
                              width={380}
                              height={barHeight}
                              data={section.data}
                              layout="vertical"
                              margin={{ top: 8, right: 24, left: 4, bottom: 8 }}
                            >
                              <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" horizontal={false} />
                              <XAxis type="number" hide />
                              <YAxis
                                dataKey="name"
                                type="category"
                                width={118}
                                axisLine={false}
                                tickLine={false}
                                tick={{ fontSize: superCompact ? 10.5 : 11.5, fill: '#52525b' }}
                                tickFormatter={(v: string) => (typeof v === 'string' && v.length > 16 ? `${v.slice(0, 15)}…` : v)}
                              />
                              <Bar
                                dataKey="value"
                                radius={[0, 6, 6, 0]}
                                barSize={superCompact ? 16 : 22}
                                isAnimationActive={false}
                              >
                                {section.data.map((entry: any, index: number) => (
                                  <Cell key={`bar-${section.key}-${index}`} fill={entry.color} />
                                ))}
                              </Bar>
                            </BarChart>
                          </div>
                        ) : (
                          <div style={{ width: '360px', height: '340px', position: 'relative', flexShrink: 0 }}>
                            <div
                              style={{
                                position: 'absolute',
                                top: 0,
                                left: 0,
                                width: '100%',
                                height: '100%',
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <span style={{ fontSize: '21px', fontWeight: 'bold', color: '#18181b' }}>
                                {currencyFormatter.format(section.total)}
                              </span>
                              <span style={{ fontSize: '13px', color: '#71717a' }}>Total</span>
                            </div>
                            <PieChart width={360} height={340}>
                              <Pie
                                data={section.data}
                                cx="50%"
                                cy="50%"
                                innerRadius={96}
                                outerRadius={142}
                                paddingAngle={2}
                                dataKey="value"
                                stroke="none"
                                isAnimationActive={false}
                              >
                                {section.data.map((entry: any, index: number) => (
                                  <Cell key={`pie-${section.key}-${index}`} fill={entry.color} />
                                ))}
                              </Pie>
                            </PieChart>
                          </div>
                        )}

                        <div
                          style={{
                            flex: 1,
                            minWidth: 0,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: superCompact ? '7px' : compact ? '10px' : '15px',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', marginBottom: '2px' }}>
                            <h3 style={{ fontSize: '19px', fontWeight: 'bold', color: '#18181b', margin: 0 }}>
                              {section.title}
                            </h3>
                            <span style={{ fontSize: '11.5px', color: '#71717a', flexShrink: 0 }}>
                              {useBarChart ? `Barras • ${section.data.length} itens` : section.subtitle}
                            </span>
                          </div>

                          {section.data.map((item: any, i: number) => {
                            const percentage = section.total > 0 ? ((item.value / section.total) * 100).toFixed(2) : '0.00';
                            const avatarSize = superCompact ? '26px' : compact ? '32px' : '38px';
                            const iconPx = superCompact ? 13 : compact ? 16 : 19;
                            const fallbackIcon = section.key.includes('tags') ? Tag : FileText;
                            const ItemIcon = (item.icon && iconMap[item.icon]) || fallbackIcon;
                            return (
                              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: compact ? '10px' : '14px', minWidth: 0, flex: 1 }}>
                                  <div
                                    style={{
                                      width: avatarSize,
                                      height: avatarSize,
                                      borderRadius: '50%',
                                      backgroundColor: item.color,
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      color: '#fff',
                                      flexShrink: 0,
                                    }}
                                  >
                                    <ItemIcon size={iconPx} color="#ffffff" strokeWidth={2.2} />
                                  </div>
                                  <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                                    <span
                                      style={{
                                        fontWeight: '600',
                                        fontSize: superCompact ? '13px' : compact ? '14px' : '15px',
                                        color: '#18181b',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {item.name}
                                    </span>
                                    {!superCompact && (
                                      <span style={{ fontSize: '12px', color: '#71717a' }}>Porcentagem</span>
                                    )}
                                  </div>
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 }}>
                                  <span style={{ fontWeight: '600', fontSize: superCompact ? '13px' : compact ? '14px' : '15px', color: section.valueColor }}>
                                    {currencyFormatter.format(item.value)}
                                  </span>
                                  {userSettings.showValues && (
                                    <span style={{ fontSize: '12px', color: '#71717a' }}>{percentage}%</span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
              </>
            ) : (
              <div style={{ width: '100%', textAlign: 'center', color: '#71717a', padding: '80px 0', fontSize: '20px', fontWeight: 500 }}>
                Sem dados suficientes no mês para gerar gráficos.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

function WalletIcon(props: any) {
  return (
    <svg
      {...props}
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
      <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
      <path d="M18 12a2 2 0 0 0 0 4h4v-4Z" />
    </svg>
  );
}

function ScaleIcon(props: any) {
  return (
    <svg
      {...props}
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" />
      <path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" />
      <path d="M7 21h10" />
      <path d="M12 3v18" />
      <path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2" />
    </svg>
  );
}
