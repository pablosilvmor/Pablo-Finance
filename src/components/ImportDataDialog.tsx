import React, { useState, useMemo } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Upload, AlertCircle, FileSpreadsheet, FileText, Trash2, ArrowLeft, History, Wallet, CheckCircle2, Sparkles } from 'lucide-react';
import { getMonthKey, useAppStore } from '../lib/store';
import { toast } from 'sonner';
import { parsePdfTransactions, deduplicateTransactions } from '../lib/gemini';
import { determineCategoryForTransaction } from '../lib/categorizer';
import { isLegacyOpeningBalanceTransaction, OpeningBalanceCleanupDialog } from './OpeningBalanceCleanupDialog';
import { Input } from '@/components/ui/input';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import * as XLSX from 'xlsx';

interface ImportDataDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

// Helper to clean column headers for resilient matching
const normalizeHeader = (h: string) => 
  (h || '')
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");

// Helper to safely parse dates from various bank CSV/XLS formats
const parseCSVDate = (dateStr: string): string | null => {
  if (!dateStr) return null;
  const str = dateStr.trim();

  // Ignore invalid / summary row placeholder dates
  if (!str || str === '00/00/0000' || str.startsWith('00/00') || str.includes('0000-00-00')) {
    return null;
  }

  if (str.includes('/') || str.includes('-') || str.includes('.')) {
    const sep = str.includes('/') ? '/' : (str.includes('-') ? '-' : '.');
    const parts = str.split(sep).map(p => p.trim());

    if (parts.length === 3) {
      let day = 0, month = 0, year = 0;
      
      if (parts[0].length === 4) {
        // YYYY-MM-DD
        year = parseInt(parts[0], 10);
        month = parseInt(parts[1], 10);
        day = parseInt(parts[2], 10);
      } else {
        // DD/MM/YYYY
        day = parseInt(parts[0], 10);
        month = parseInt(parts[1], 10);
        year = parseInt(parts[2], 10);
        if (year < 100) year += 2000;
      }

      if (day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 1900 && year <= 2100) {
        const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
        if (!isNaN(d.getTime())) {
          return d.toISOString();
        }
      }
    }
  }

  const num = parseFloat(str);
  if (!isNaN(num) && num > 30000 && num < 60000) {
    const excelEpoch = new Date(Date.UTC(1899, 11, 30));
    const millis = num * 24 * 60 * 60 * 1000;
    const d = new Date(excelEpoch.getTime() + millis);
    if (!isNaN(d.getTime())) {
      return d.toISOString();
    }
  }

  return null;
};

// Helper to parse amount and detect negative sign (including trailing D/C bank notation)
const parseAmountAndSign = (rawVal: string): { amount: number; isNegative: boolean } => {
  if (!rawVal) return { amount: 0, isNegative: false };
  let str = rawVal.trim().replace(/[R$\s]/g, '');
  const isDebitSuffix = /[dD]$/.test(str) && !/[a-zA-Z]{2,}$/.test(str);
  str = str.replace(/[cCdD]$/, '').trim();
  const isNegative = str.includes('-') || str.startsWith('(') || isDebitSuffix;
  str = str.replace(/[-()]/g, '').trim();

  if (str.includes(',') && str.includes('.')) {
    // Brazilian format: 1.649,36 -> 1649.36
    str = str.replace(/\./g, '').replace(',', '.');
  } else if (str.includes(',')) {
    // Brazilian format: 56,92 -> 56.92
    str = str.replace(',', '.');
  }

  const num = parseFloat(str) || 0;
  return { amount: Math.abs(num), isNegative: isNegative || num < 0 };
};

// Helper to detect explicit opening balance ("SALDO ANTERIOR") rows from statements
const isOpeningBalanceRow = (description: string, allColumns?: string[]): boolean => {
  const texts = [description, ...(allColumns || [])];
  for (const text of texts) {
    if (!text || typeof text !== 'string') continue;
    const lower = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (lower.includes('saldo bloqueado')) continue;
    if (
      lower.includes('saldo anterior') ||
      lower.includes('saldo do mes anterior') ||
      lower.includes('saldo mes anterior') ||
      lower.includes('saldo inicial') ||
      lower.includes('saldo transportado') ||
      lower.includes('saldo de abertura') ||
      /\bsaldo\s*ant\.?\b/.test(lower)
    ) {
      return true;
    }
  }
  return false;
};

// Infer which YYYY-MM statement month an opening balance belongs to
const inferTargetMonthKey = (
  extractedTransactions: { date: string }[],
  referenceDateRaw?: string | null,
  statementMonthHint?: string | null
): string => {
  if (extractedTransactions.length > 0) {
    const counts: Record<string, number> = {};
    extractedTransactions.forEach((t) => {
      const d = new Date(t.date);
      if (!isNaN(d.getTime())) {
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        counts[key] = (counts[key] || 0) + 1;
      }
    });
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (top?.[0]) return top[0];
  }

  if (statementMonthHint && /^\d{4}-\d{2}$/.test(statementMonthHint)) {
    return statementMonthHint;
  }

  if (referenceDateRaw) {
    const iso = parseCSVDate(referenceDateRaw);
    if (iso) {
      const d = new Date(iso);
      if (!isNaN(d.getTime())) {
        const day = d.getUTCDate();
        // Se a referência for fim do mês anterior (ex: 30/10), o saldo inicial pertence ao mês seguinte (novembro)
        const target = day >= 25
          ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
          : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
        return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, '0')}`;
      }
    }
  }

  return getMonthKey(new Date());
};

// Helper to filter out account summary / balance info lines
const isSummaryOrInvalidRow = (
  description: string, 
  rawDateStr: string, 
  amount: number,
  allColumns?: string[]
): boolean => {
  if (!rawDateStr || rawDateStr.trim() === '00/00/0000' || rawDateStr.trim().startsWith('00/00')) {
    return true;
  }

  // Combine description and all cell values from the row to check
  const textsToCheck = [description, ...(allColumns || [])];

  for (const text of textsToCheck) {
    if (!text || typeof text !== 'string') continue;
    const clean = text.trim();
    if (!clean) continue;

    const norm = clean
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]/g, "");

    if (
      norm === 'saldo' ||
      norm === 'saldos' ||
      norm === 'resumo' ||
      norm === 'saldoinforma' ||
      norm.includes('saldododia') ||
      norm.includes('saldoanterior') ||
      norm.includes('saldoatual') ||
      norm.includes('saldofinal') ||
      norm.includes('saldoparcial') ||
      norm.includes('saldobloqueado') ||
      norm.includes('saldobloqueadoanterior') ||
      norm.includes('saldoprovisorio') ||
      norm.includes('saldofim') ||
      norm.includes('saldoconta') ||
      norm.includes('saldodisponivel') ||
      norm.includes('saldodevedor') ||
      norm.includes('saldocredor') ||
      norm.includes('saldocc') ||
      norm.includes('saldofinaldia') ||
      norm.includes('saldodofinal') ||
      norm.includes('saldonofinal') ||
      norm.includes('resumododia') ||
      norm.includes('resumoconta') ||
      norm.includes('totalentradas') ||
      norm.includes('totalsaidas') ||
      norm.includes('totaldodia') ||
      norm.includes('totallancamentos') ||
      norm.includes('posicaoconsolidada')
    ) {
      return true;
    }
  }

  // Also check normalized words in description
  const lowerDesc = (description || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (
    lowerDesc.includes('saldo do dia') ||
    lowerDesc.includes('saldo do final do dia') ||
    lowerDesc.includes('saldo anterior') ||
    lowerDesc.includes('saldo bloqueado') ||
    lowerDesc.includes('saldo final') ||
    lowerDesc.includes('saldo atual') ||
    lowerDesc.includes('saldo em c/c') ||
    lowerDesc.includes('saldo c/c') ||
    lowerDesc.includes('saldo conta') ||
    lowerDesc.includes('saldo credor') ||
    lowerDesc.includes('saldo devedor') ||
    lowerDesc.includes('resumo do dia')
  ) {
    return true;
  }

  // If description fell back to generic "Importação linha X" and row contains saldo
  const descNorm = (description || '')
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");

  if (descNorm.startsWith('importacaolinha')) {
    const rowStr = (allColumns || []).join(' ').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (rowStr.includes('saldo')) {
      return true;
    }
  }

  return false;
};

export const ImportDataDialog = ({ open, onOpenChange }: ImportDataDialogProps) => {
  const { bulkUpsertTransactions, bulkDeleteTransactions, categories, transactions, setViewDate, userSettings, setOpeningBalance } = useAppStore();
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressText, setProgressText] = useState('');
  const [view, setView] = useState<'import' | 'history' | 'opening-balance-confirm'>('import');
  const [isCleanupOpen, setIsCleanupOpen] = useState(false);
  const [pendingOpeningBalance, setPendingOpeningBalance] = useState<{
    amount: number;
    referenceDate?: string;
    description: string;
    targetMonthKey: string;
  } | null>(null);
  const [openingBalanceInput, setOpeningBalanceInput] = useState('');
  const [openingBalanceMonth, setOpeningBalanceMonth] = useState('');

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setFile(e.dataTransfer.files[0]);
    }
  };

  const handleImport = async () => {
    if (!file) return;
    setIsProcessing(true);
    setProgress(5);
    setProgressText('Lendo arquivo...');

    let progressInterval: NodeJS.Timeout;

    try {
      const fileExt = file.name.split('.').pop()?.toUpperCase() || 'DATA';
      const importId = `imp-${fileExt}-${Date.now()}`;
      let newTransactions: any[] = [];
      let detectedOpeningBalance: { amount: number; referenceDate?: string; description: string } | null = null;
      let pdfStatementMonth: string | null = null;

      if (file.name.toLowerCase().endsWith('.pdf')) {
        setProgressText('Preparando PDF...');
        // Read PDF as base64
        const buffer = await file.arrayBuffer();
        const base64 = btoa(new Uint8Array(buffer).reduce((data, byte) => data + String.fromCharCode(byte), ''));
        
        setProgressText('Analisando transações com IA... (isso pode levar um minuto)');
        setProgress(15);
        
        // Simulate progress for PDF processing
        progressInterval = setInterval(() => {
          setProgress(prev => {
            if (prev >= 85) return prev;
            return prev + Math.floor(Math.random() * 5) + 1; // max 90
          });
        }, 1500);

        const pdfResult = await parsePdfTransactions(base64, categories);
        const pdfData = pdfResult.transactions || [];
        pdfStatementMonth = pdfResult.statementMonth || null;

        if (pdfResult.openingBalance && typeof pdfResult.openingBalance.amount === 'number') {
          detectedOpeningBalance = {
            amount: pdfResult.openingBalance.amount,
            referenceDate: pdfResult.openingBalance.referenceDate,
            description: pdfResult.openingBalance.description || 'SALDO ANTERIOR',
          };
        }
        
        clearInterval(progressInterval);
        setProgress(90);

        if ((!pdfData || pdfData.length === 0) && !detectedOpeningBalance) {
          throw new Error('Nenhuma transação foi encontrada no PDF ou ocorreu um erro de leitura pela IA.');
        }

        const defaultCategory = categories[0]?.id || '';
        
        newTransactions = pdfData.map((t, index) => {
          let type: 'income' | 'expense' = t.type === 'income' ? 'income' : 'expense';
          let amount = Math.abs(parseFloat(String(t.amount).replace(/,/g, '.')) || 0);

          let parsedDate = new Date();
          if (t.date) {
            // Tentar ISO YYYY-MM-DD
            let d = new Date(`${t.date}T12:00:00Z`);
            if (!isNaN(d.getTime())) {
              parsedDate = d;
            } else {
               // Split por barra ou traço
               const separator = t.date.includes('/') ? '/' : (t.date.includes('-') ? '-' : null);
               if (separator) {
                 const parts = t.date.split(separator);
                 if (parts.length === 3) {
                   let year = parts[2];
                   if (year.length === 2) {
                     year = '20' + year;
                   }
                   // Se a primeira parte tiver 4 dígitos, é YYYY-MM-DD
                   if (parts[0].length === 4) {
                     d = new Date(`${parts[0]}-${parts[1]}-${parts[2]}T12:00:00Z`);
                   } else {
                     d = new Date(`${year}-${parts[1]}-${parts[0]}T12:00:00Z`);
                   }
                 } else if (parts.length === 2) {
                   // DD/MM assume o ano atual
                   const currentYear = new Date().getFullYear();
                   d = new Date(`${currentYear}-${parts[1]}-${parts[0]}T12:00:00Z`);
                 }
                 
                 if (!isNaN(d.getTime())) {
                   parsedDate = d;
                 }
               }
               
               if (isNaN(parsedDate.getTime()) || parsedDate.getFullYear() < 2000 || parsedDate.getFullYear() > 2100) {
                 d = new Date(t.date);
                 if (!isNaN(d.getTime())) {
                   if (d.getFullYear() < 2000 || d.getFullYear() > 2100) {
                     d.setFullYear(new Date().getFullYear());
                   }
                   parsedDate = d;
                 } else {
                   console.error("Data inválida recebida:", t.date);
                   parsedDate = new Date(); // fallback safe
                 }
               }
            }
          }
          
          let finalCategoryId = determineCategoryForTransaction(
            t.description || '',
            type,
            categories,
            transactions
          );

          if (t.categoryId && !finalCategoryId) {
             const found = categories.find(c => 
               c.id === t.categoryId || 
               c.name.toLowerCase() === String(t.categoryId).toLowerCase() ||
               c.name.toLowerCase().includes(String(t.categoryId).toLowerCase()) 
             );
             if (found) {
               finalCategoryId = found.id;
             }
          }
          
          if (isOpeningBalanceRow(t.description || '')) {
            if (!detectedOpeningBalance) {
              const signed = type === 'expense' ? -Math.abs(amount) : Math.abs(amount);
              detectedOpeningBalance = {
                amount: signed,
                referenceDate: t.date || undefined,
                description: t.description || 'SALDO ANTERIOR',
              };
            }
            return null;
          }

          if (isSummaryOrInvalidRow(t.description || '', parsedDate.toISOString(), amount)) {
            return null;
          }

          return {
            id: `${importId}-${index}`,
            date: parsedDate.toISOString(),
            description: t.description || `Importação PDF ${index + 1}`,
            amount,
            type,
            categoryId: finalCategoryId,
            status: 'paid' as const,
            importId
          };
        }).filter(Boolean);

      } else if (file.name.toLowerCase().endsWith('.ofx')) {
        setProgressText('Processando OFX...');
        setProgress(40);
        const text = await file.text();
        
        // Simple OFX Parser using Regex
        const transactionsMatch = text.match(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/g);
        
        if (!transactionsMatch || transactionsMatch.length === 0) {
          throw new Error('Nenhuma transação encontrada no arquivo OFX.');
        }

        const defaultCategory = categories[0]?.id || '';
        
        newTransactions = transactionsMatch.map((match, index) => {
          const type = match.match(/<TRNTYPE>(.*?)<\/TRNTYPE>|<TRNTYPE>(.*)/)?.[1]?.trim().toLowerCase() || 
                       match.match(/<TRNTYPE>(.*)/)?.[1]?.trim().toLowerCase();
          const dateStr = match.match(/<DTPOSTED>(.*?)<\/DTPOSTED>|<DTPOSTED>(.*)/)?.[1]?.trim() || 
                          match.match(/<DTPOSTED>(.*)/)?.[1]?.trim();
          const amountStr = match.match(/<TRNAMT>(.*?)<\/TRNAMT>|<TRNAMT>(.*)/)?.[1]?.trim() || 
                            match.match(/<TRNAMT>(.*)/)?.[1]?.trim();
          const memo = match.match(/<MEMO>(.*?)<\/MEMO>|<MEMO>(.*)/)?.[1]?.trim() || 
                       match.match(/<MEMO>(.*)/)?.[1]?.trim();
          const name = match.match(/<NAME>(.*?)<\/NAME>|<NAME>(.*)/)?.[1]?.trim() || 
                       match.match(/<NAME>(.*)/)?.[1]?.trim();

          if (!dateStr || !amountStr) return null;

          // Parse Date (Format: YYYYMMDD...)
          let isoDate = new Date().toISOString();
          if (dateStr.length >= 8) {
            const year = dateStr.substring(0, 4);
            const month = dateStr.substring(4, 6);
            const day = dateStr.substring(6, 8);
            isoDate = new Date(`${year}-${month}-${day}T12:00:00Z`).toISOString();
          }

          let amount = parseFloat(amountStr.replace(',', '.')) || 0;
          const transType: 'income' | 'expense' = amount > 0 ? 'income' : 'expense';
          amount = Math.abs(amount);

          const description = name || memo || `Importação OFX ${index + 1}`;
          if (isOpeningBalanceRow(description)) {
            if (!detectedOpeningBalance) {
              const signed = transType === 'expense' ? -Math.abs(amount) : Math.abs(amount);
              detectedOpeningBalance = {
                amount: signed,
                referenceDate: isoDate.split('T')[0],
                description,
              };
            }
            return null;
          }

          const categoryId = determineCategoryForTransaction(
            description,
            transType,
            categories,
            transactions
          );

          return {
            id: `${importId}-${index}`,
            date: isoDate,
            description,
            amount,
            type: transType,
            categoryId,
            status: 'paid' as const,
            importId
          };
        }).filter(Boolean) as any[];

        setProgress(70);
      } else {
        setProgressText('Processando arquivo...');
        setProgress(40);
        
        let lines: string[][] = [];
        const fileNameLower = file.name.toLowerCase();
        
        if (fileNameLower.endsWith('.xlsx') || fileNameLower.endsWith('.xls') || fileNameLower.endsWith('.ods')) {
          setProgressText('Lendo planilha Excel (Sicoob/Bancos)...');
          const buffer = await file.arrayBuffer();
          const workbook = XLSX.read(buffer, { type: 'array' });
          const firstSheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[firstSheetName];
          const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' }) as any[][];
          lines = jsonData.map(row => row.map(cell => String(cell !== undefined && cell !== null ? cell : '')));
        } else {
          setProgressText('Lendo arquivo CSV/Texto...');
          const text = await file.text();
          const Papa = await import('papaparse');
          
          const parsed = Papa.parse(text, {
            header: false,
            skipEmptyLines: 'greedy',
            delimiter: "", // auto-detect delimiter (comma, semicolon, tab)
          });

          if (parsed.errors.length > 0) {
            console.warn('PapaParse errors:', parsed.errors);
          }

          lines = parsed.data as string[][];
        }

        setProgress(70);

        const filteredLines = lines.filter(row => row && row.some(cell => cell && String(cell).trim() !== ''));

        if (filteredLines.length === 0) {
          throw new Error('O arquivo está vazio.');
        }

        const linesToUse = filteredLines;

        // Intelligent header search in the first 15 lines (handles Sicoob, Banco do Brasil, etc., with metadata headers at top)
        let headerRowIndex = 0;
        let dateIdx = -1;
        let descIdx = -1;
        let detailsIdx = -1;
        let catIdx = -1;
        let typeIdx = -1;
        let valIdx = -1;

        for (let i = 0; i < Math.min(linesToUse.length, 15); i++) {
          const row = linesToUse[i];
          const cleanedRow = row.map(normalizeHeader);
          const hasDate = cleanedRow.some(h => h.includes('data') || h.includes('date') || h === 'dt');
          const hasValueOrDesc = cleanedRow.some(h => h.includes('valor') || h.includes('amount') || h.includes('val') || h.includes('vlr') || h.includes('historico') || h.includes('hist') || h.includes('lancamento') || h.includes('descricao') || h.includes('documento') || h.includes('doc'));

          if (hasDate && hasValueOrDesc) {
            headerRowIndex = i;
            break;
          }
        }

        const headers = linesToUse[headerRowIndex] || linesToUse[0];
        const cleanedHeaders = headers.map(normalizeHeader);

        const isNubankCreditCard = cleanedHeaders.includes('date') && cleanedHeaders.includes('title') && cleanedHeaders.includes('amount');

        dateIdx = cleanedHeaders.findIndex(h => h.includes('data') || h.includes('date') || h === 'dt');
        
        // Prioritize actual transaction description/history columns over document number
        descIdx = cleanedHeaders.findIndex(h => 
          h.includes('historico') || 
          h.includes('hist') || 
          h.includes('descricao') || 
          h.includes('descri') || 
          h.includes('lancamento') || 
          h.includes('discriminacao') || 
          h.includes('memo') || 
          h.includes('title')
        );

        const docIdx = cleanedHeaders.findIndex(h => 
          h.includes('documento') || 
          h.includes('doc') || 
          h.includes('ndoc') || 
          h.includes('numdoc')
        );

        if (descIdx === -1 && docIdx !== -1) {
          descIdx = docIdx;
        }

        detailsIdx = cleanedHeaders.findIndex(h => 
          h.includes('informacoes') || 
          h.includes('complement') || 
          h.includes('detalhe') || 
          h.includes('obs')
        );
        catIdx = cleanedHeaders.findIndex(h => h.includes('categoria') || h.includes('category'));
        typeIdx = cleanedHeaders.findIndex(h => h.includes('tipolancamento') || h.includes('tipo') || h.includes('type') || h.includes('natureza'));
        valIdx = cleanedHeaders.findIndex(h => h.includes('valor') || h.includes('amount') || h.includes('val') || h.includes('vlr'));

        // Fallbacks if indices are missing
        if (dateIdx === -1) dateIdx = 0;
        if (valIdx === -1) {
          for (let col = 0; col < headers.length; col++) {
            let numericCount = 0;
            for (let r = headerRowIndex + 1; r < Math.min(linesToUse.length, headerRowIndex + 10); r++) {
              const val = linesToUse[r]?.[col];
              if (val && /[0-9]+[,\.][0-9]+/.test(val)) {
                numericCount++;
              }
            }
            if (numericCount >= 1) {
              valIdx = col;
              break;
            }
          }
        }

        if (dateIdx === -1 || valIdx === -1) {
          throw new Error('Colunas obrigatórias de data e valor não foram encontradas no arquivo.');
        }

        // Scan metadata rows above header for opening balance (e.g. "Saldo Anterior: 1.500,00")
        for (let i = 0; i < headerRowIndex; i++) {
          const metaRow = linesToUse[i];
          if (metaRow && isOpeningBalanceRow('', metaRow) && !detectedOpeningBalance) {
            let metaAmountStr = '';
            let metaDateStr = '';
            for (const cell of metaRow) {
              const str = String(cell || '').trim();
              if (!str) continue;
              if (!metaDateStr && /^\d{2}[\/\.-]\d{2}[\/\.-]\d{2,4}$/.test(str)) {
                metaDateStr = str;
              }
              if (/[0-9]+[,\.][0-9]{2}/.test(str)) {
                metaAmountStr = str;
              }
            }
            if (metaAmountStr) {
              const { amount: metaAmt, isNegative: metaNeg } = parseAmountAndSign(metaAmountStr);
              detectedOpeningBalance = {
                amount: metaNeg ? -metaAmt : metaAmt,
                referenceDate: metaDateStr || undefined,
                description: metaRow.filter(Boolean).join(' ').slice(0, 80) || 'SALDO ANTERIOR',
              };
            }
          }
        }

        const dataRows = linesToUse.slice(headerRowIndex + 1);
        const defaultCategory = categories[0]?.id || '';

        newTransactions = dataRows.map((columns, index) => {
          if (!columns || columns.length < 2) return null;

          const rawDateStr = columns[dateIdx] || '';
          const rawDesc = descIdx !== -1 && columns[descIdx] ? columns[descIdx].trim() : '';
          const rawDetails = detailsIdx !== -1 && columns[detailsIdx] ? columns[detailsIdx].trim() : '';
          const rawDoc = docIdx !== -1 && docIdx !== descIdx && columns[docIdx] ? columns[docIdx].trim() : '';

          let description = '';
          if (rawDesc && rawDetails && rawDesc !== rawDetails) {
            description = `${rawDesc} - ${rawDetails}`;
          } else {
            description = rawDesc || rawDetails || (rawDoc && rawDoc.toLowerCase() !== 'pix' ? rawDoc : '') || `Importação linha ${index + 1}`;
          }

          // Check opening balance BEFORE filtering out invalid/previous-month dates
          if (isOpeningBalanceRow(description, columns)) {
            if (!detectedOpeningBalance) {
              let rawBalVal = columns[valIdx] || '';
              if (!rawBalVal || !/[0-9]/.test(rawBalVal)) {
                const numericCells = columns.filter((c) => /[0-9]+[,\.][0-9]{2}/.test(String(c || '')));
                rawBalVal = numericCells[numericCells.length - 1] || '0';
              }
              const { amount: obAmt, isNegative: obNeg } = parseAmountAndSign(rawBalVal);
              const rawObType = typeIdx !== -1 && columns[typeIdx] ? columns[typeIdx].trim().toLowerCase() : '';
              const isDebitType = rawObType.includes('debito') || rawObType.includes('débito') || rawObType.includes('saida') || rawObType.includes('saída') || rawObType === 'd';
              const signedOb = (obNeg || isDebitType) ? -Math.abs(obAmt) : Math.abs(obAmt);
              detectedOpeningBalance = {
                amount: signedOb,
                referenceDate: rawDateStr && rawDateStr !== '00/00/0000' ? rawDateStr.trim() : undefined,
                description: rawDesc || rawDetails || 'SALDO ANTERIOR',
              };
            }
            return null;
          }

          const isoDate = parseCSVDate(rawDateStr);
          if (!isoDate) return null; // Invalid date or summary row date

          const rawAmount = columns[valIdx] || '0';
          const { amount, isNegative } = parseAmountAndSign(rawAmount);

          if (isSummaryOrInvalidRow(description, rawDateStr, amount, columns)) {
            return null;
          }

          // Determine transaction type
          let type: 'income' | 'expense' = 'expense';
          const rawType = typeIdx !== -1 && columns[typeIdx] ? columns[typeIdx].trim().toLowerCase() : '';

          if (rawType) {
            if (rawType.includes('sada') || rawType.includes('saida') || rawType.includes('saída') || rawType.includes('débito') || rawType.includes('debito') || (rawType.startsWith('s') || rawType.startsWith('d')) && !rawType.includes('entrada') && !rawType.includes('receita') && !rawType.includes('income')) {
              type = 'expense';
            } else if (rawType.includes('entrada') || rawType.includes('receita') || rawType.includes('income') || rawType.includes('crédito') || rawType.includes('credito') || rawType.startsWith('e') || rawType.startsWith('c')) {
              type = 'income';
            } else {
              type = isNegative ? 'expense' : 'income';
            }
          } else if (isNubankCreditCard) {
            type = amount > 0 ? 'expense' : 'income';
          } else if (isNegative) {
            type = 'expense';
          } else {
            type = 'income';
          }

          let categoryId = '';
          if (catIdx !== -1 && columns[catIdx]) {
            const found = categories.find(c => c.name.toLowerCase() === columns[catIdx].toLowerCase());
            if (found) categoryId = found.id;
          }

          if (!categoryId) {
            categoryId = determineCategoryForTransaction(
              description,
              type,
              categories,
              transactions
            );
          }

          return {
            id: `${importId}-${index}`,
            date: isoDate,
            description,
            amount,
            type,
            categoryId,
            status: 'paid' as const,
            importId
          };
        }).filter(Boolean) as any[];
      }

      setProgressText('Analisando duplicidades com IA...');
      setProgress(95);

      const newDates = new Set(newTransactions.map(t => new Date(t.date).toDateString()));
      
      // Select only required fields to avoid blowing up context window
      const relevantExisting = transactions
          .filter(t => newDates.has(new Date(t.date).toDateString()))
          .map(t => ({ id: t.id, date: t.date, amount: t.amount, description: t.description }));
          
      const relevantNew = newTransactions.map(t => ({ id: t.id, date: t.date, amount: t.amount, description: t.description }));

      const nonDuplicateNewItems = await deduplicateTransactions(relevantNew, relevantExisting);
      const nonDuplicateNewIds = new Set(nonDuplicateNewItems.map((t: any) => t.id));
      
      const uniqueTransactions = newTransactions.filter(t => nonDuplicateNewIds.has(t.id));

      if (uniqueTransactions.length === 0 && !detectedOpeningBalance) {
        toast.info('Todas as transações do arquivo já foram importadas anteriormente.');
      } else if (uniqueTransactions.length > 0) {
        await bulkUpsertTransactions(uniqueTransactions);
        setProgress(100);
        setProgressText('Concluído!');
        // Delay closing slightly so user sees 100%
        await new Promise(r => setTimeout(r, 600));
        toast.success(`${uniqueTransactions.length} novas transações importadas com sucesso!`);
        const latestTransaction = uniqueTransactions.reduce((latest, current) => {
           const currentDate = new Date(current.date);
           const latestDate = new Date(latest.date);
           return currentDate > latestDate ? current : latest;
        }, uniqueTransactions[0]);
        if (latestTransaction) {
           setViewDate(new Date(latestTransaction.date));
        }
      }

      setFile(null);
      setProgress(0);

      if (detectedOpeningBalance) {
        const inferredMonth = inferTargetMonthKey(newTransactions, detectedOpeningBalance.referenceDate, pdfStatementMonth);
        setPendingOpeningBalance({
          ...detectedOpeningBalance,
          targetMonthKey: inferredMonth,
        });
        setOpeningBalanceInput(detectedOpeningBalance.amount.toFixed(2));
        setOpeningBalanceMonth(inferredMonth);
        setView('opening-balance-confirm');
      } else {
        onOpenChange(false);
      }
      
    } catch (e: any) {
      if (progressInterval!) clearInterval(progressInterval);
      toast.error(e.message || 'Erro ao processar o arquivo.');
    } finally {
      setIsProcessing(false);
      setProgressText('');
      setProgress(0);
    }
  };

  const importHistory = useMemo(() => {
    const historyMap = new Map<string, { importId: string, count: number, timestamp: number, type: string }>();
    
    transactions.forEach(t => {
      if (t.importId) {
        if (!historyMap.has(t.importId)) {
          const parts = t.importId.split('-');
          // Format expected: imp-[TYPE]-[TIMESTAMP]
          let type = parts.length >= 3 ? parts[1] : (t.description.includes('PDF') ? 'PDF' : (t.description.includes('OFX') ? 'OFX' : 'CSV'));
          
          // Force OFX type if importId contains OFX
          if (t.importId.includes('OFX')) type = 'OFX';
          
          const timestamp = parseInt(parts[parts.length - 1]) || Date.now();
          
          historyMap.set(t.importId, { 
            importId: t.importId, 
            count: 1, 
            timestamp,
            type
          });
        } else {
          historyMap.get(t.importId)!.count++;
        }
      }
    });

    return Array.from(historyMap.values()).sort((a, b) => b.timestamp - a.timestamp);
  }, [transactions]);

  const invalidSaldoTransactions = useMemo(() => {
    return transactions.filter(t => {
      if (isLegacyOpeningBalanceTransaction(t)) return false;
      const desc = (t.description || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      return (
        desc.includes('saldo do dia') ||
        desc.includes('saldo bloqueado') ||
        desc.includes('saldo final') ||
        desc.includes('saldo atual') ||
        desc.includes('saldo parcial') ||
        desc.includes('resumo do dia') ||
        /^importacao linha \d+$/i.test(desc)
      );
    });
  }, [transactions]);

  const legacyOpeningBalanceTransactions = useMemo(() => {
    return transactions.filter(isLegacyOpeningBalanceTransaction);
  }, [transactions]);

  const handleConfirmOpeningBalance = async () => {
    if (!pendingOpeningBalance || !openingBalanceMonth) {
      setView('import');
      onOpenChange(false);
      return;
    }
    const parsedVal = parseFloat(openingBalanceInput.replace(',', '.'));
    if (isNaN(parsedVal)) {
      toast.error('Informe um valor numérico válido para o Saldo Inicial.');
      return;
    }

    await setOpeningBalance(openingBalanceMonth, {
      amount: parsedVal,
      source: 'import',
      description: pendingOpeningBalance.description || 'SALDO ANTERIOR',
      referenceDate: pendingOpeningBalance.referenceDate,
      updatedAt: new Date().toISOString(),
    });

    const [y, m] = openingBalanceMonth.split('-').map(Number);
    if (y && m) {
      setViewDate(new Date(y, m - 1, 1));
    }

    const monthLabel = y && m
      ? format(new Date(y, m - 1, 1), 'MMMM/yyyy', { locale: ptBR })
      : openingBalanceMonth;
    toast.success(`Saldo Inicial de ${monthLabel} salvo com sucesso (sem alterar receitas/despesas)!`);

    setPendingOpeningBalance(null);
    setView('import');
    onOpenChange(false);
  };

  const handleDeleteInvalidSaldos = async () => {
    const ids = invalidSaldoTransactions.map(t => t.id);
    if (ids.length === 0) return;
    try {
      await bulkDeleteTransactions(ids);
      toast.success(`${ids.length} lançamentos indevidos de saldo foram removidos!`);
    } catch (e) {
      toast.error('Erro ao remover lançamentos de saldo.');
    }
  };

  const handleDeleteImport = async (importId: string) => {
    const idsToDelete = transactions.filter(t => t.importId === importId).map(t => t.id);
    if (idsToDelete.length === 0) return;
    
    try {
      await bulkDeleteTransactions(idsToDelete);
      toast.success(`${idsToDelete.length} transações removidas com sucesso.`);
    } catch (e) {
      toast.error('Erro ao remover importação.');
    }
  };

  const formatMonthName = (monthKey: string) => {
    const [y, m] = monthKey.split('-').map(Number);
    if (!y || !m) return monthKey;
    const lbl = format(new Date(y, m - 1, 1), 'MMMM yyyy', { locale: ptBR });
    return lbl.charAt(0).toUpperCase() + lbl.slice(1);
  };

  const currencyFormatter = useMemo(() => new Intl.NumberFormat(userSettings.language || 'pt-BR', {
    style: 'currency',
    currency: userSettings.currency || 'BRL',
  }), [userSettings.language, userSettings.currency]);

  return (
    <>
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (!nextOpen) {
        setPendingOpeningBalance(null);
        setView('import');
      }
      onOpenChange(nextOpen);
    }}>
      <DialogContent className="sm:max-w-[480px]">
        {view === 'opening-balance-confirm' && pendingOpeningBalance ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Wallet className="w-5 h-5 text-primary" />
                Saldo Anterior Detectado
              </DialogTitle>
              <DialogDescription>
                Encontramos o saldo do mês anterior no extrato. Em vez de criar uma receita ou despesa falsa (que distorceria seus gráficos), definiremos este valor como o <strong>Saldo Inicial</strong> do mês.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 pt-3">
              <div className="p-3 rounded-xl bg-primary/10 border border-primary/20 text-xs space-y-1">
                <div className="font-semibold text-primary flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Linha identificada no extrato
                </div>
                <div className="text-zinc-700 dark:text-zinc-300">
                  {pendingOpeningBalance.description}
                  {pendingOpeningBalance.referenceDate ? ` • Ref. ${pendingOpeningBalance.referenceDate}` : ''}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Mês do extrato ({formatMonthName(openingBalanceMonth)})
                  </label>
                  <Input
                    type="month"
                    value={openingBalanceMonth}
                    onChange={(e) => setOpeningBalanceMonth(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Valor do Saldo Inicial
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    value={openingBalanceInput}
                    onChange={(e) => setOpeningBalanceInput(e.target.value)}
                  />
                </div>
              </div>

              {userSettings.openingBalances?.[openingBalanceMonth] && (
                <div className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 p-2.5 rounded-lg">
                  Já existe um Saldo Inicial salvo para {formatMonthName(openingBalanceMonth)} ({currencyFormatter.format(userSettings.openingBalances[openingBalanceMonth].amount)}). Ao confirmar, ele será atualizado.
                </div>
              )}

              <div className="text-xs text-zinc-500 bg-zinc-50 dark:bg-zinc-900 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800">
                <span className="font-medium text-zinc-700 dark:text-zinc-300 block mb-1">Fórmula aplicada no mês e no PDF:</span>
                Saldo Inicial + (+) Receitas - (-) Despesas = (=) Saldo Final do Extrato
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-border">
                <Button
                  variant="outline"
                  onClick={() => {
                    setPendingOpeningBalance(null);
                    setView('import');
                    onOpenChange(false);
                  }}
                >
                  Ignorar saldo anterior
                </Button>
                <Button onClick={handleConfirmOpeningBalance} className="bg-primary hover:bg-primary/90 text-primary-foreground">
                  Aplicar como Saldo Inicial
                </Button>
              </div>
            </div>
          </>
        ) : view === 'import' ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex justify-between items-center pr-6">
                Importar Dados
                <Button variant="ghost" size="sm" onClick={() => setView('history')} className="text-zinc-500 gap-1 h-8 px-2 -mr-4">
                  <History className="w-4 h-4" />
                  Histórico
                </Button>
              </DialogTitle>
              <DialogDescription>
                Faça upload de um arquivo PDF ou CSV (como um extrato bancário) para adicionar lançamentos em lote.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-6 pt-4">
              <div 
                className={`flex flex-col items-center justify-center p-6 border-2 border-dashed rounded-xl transition-colors ${
                  isDragging 
                    ? 'border-primary bg-primary/5' 
                    : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50'
                }`}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
              >
                <input 
                  type="file" 
                  id="data-upload" 
                  accept=".csv,.xls,.xlsx,.ods,.txt,.pdf,.ofx,application/pdf,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="hidden" 
                  onChange={handleFileChange}
                />
                {file ? (
                  <div className="flex flex-col items-center gap-2 text-primary">
                    {file.name.toLowerCase().endsWith('.pdf') ? <FileText className="w-8 h-8" /> : <FileSpreadsheet className="w-8 h-8" />}
                    <span className="font-medium text-sm text-center">{file.name}</span>
                    <Button variant="link" size="sm" onClick={() => setFile(null)} className="h-6 text-red-500">Remover</Button>
                  </div>
                ) : (
                  <label htmlFor="data-upload" className="flex flex-col items-center gap-2 cursor-pointer hover:opacity-80 transition-opacity">
                    <Upload className={`w-8 h-8 ${isDragging ? 'text-primary' : 'text-zinc-400'}`} />
                    <span className="font-medium text-sm text-center text-zinc-600 dark:text-zinc-400">
                      {isDragging ? 'Solte o arquivo aqui' : 'Clique ou arraste um arquivo PDF, CSV ou OFX'}
                    </span>
                    <span className="text-xs text-zinc-400 text-center">PDFs usam IA para identificar transações automaticamente.</span>
                  </label>
                )}
              </div>
              
              {isProcessing && (
                <div className="space-y-2">
                  <div className="flex justify-between text-xs text-zinc-500 font-medium">
                    <span>{progressText}</span>
                    <span>{progress}%</span>
                  </div>
                  <div className="w-full h-2 bg-zinc-100 dark:bg-zinc-800 rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-primary transition-all duration-300 ease-out" 
                      style={{ width: `${progress}%` }} 
                    />
                  </div>
                </div>
              )}

              {invalidSaldoTransactions.length > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/20 p-3 rounded-xl flex items-center justify-between text-xs text-amber-500">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 text-amber-500" />
                    <span>{invalidSaldoTransactions.length} lançamentos de saldo indevidos ("Saldo do dia") detectados.</span>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleDeleteInvalidSaldos}
                    className="text-red-400 hover:text-red-300 hover:bg-red-500/10 h-7 text-xs px-2 shrink-0"
                  >
                    Excluir ({invalidSaldoTransactions.length})
                  </Button>
                </div>
              )}

              {legacyOpeningBalanceTransactions.length > 0 && (
                <div className="bg-purple-500/10 border border-purple-500/20 p-3 rounded-xl flex items-center justify-between gap-2 text-xs text-purple-600 dark:text-purple-300">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 shrink-0 text-primary" />
                    <span>
                      {legacyOpeningBalanceTransactions.length} lançamento(s) antigo(s) de <strong>Saldo Anterior</strong> detectado(s). (Seus dados passados ficam preservados.)
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setIsCleanupOpen(true)}
                    className="text-primary hover:bg-primary/10 h-7 text-xs px-2 shrink-0 font-semibold"
                  >
                    Limpar / Migrar
                  </Button>
                </div>
              )}

              <div className="bg-amber-50 dark:bg-amber-900/20 p-3 rounded-lg flex gap-3 text-sm text-amber-800 dark:text-amber-500">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <p>O sistema tentará categorizar automaticamente e detectar o Saldo Anterior do extrato como Saldo Inicial, sem distorcer receitas ou despesas.</p>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-border">
                <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
                <Button onClick={handleImport} disabled={!file || isProcessing} className="bg-primary hover:bg-primary/90 text-primary-foreground">
                  {isProcessing ? 'Importando...' : 'Importar dados'}
                </Button>
              </div>
            </div>
          </>
        ) : (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="icon" onClick={() => setView('import')} className="h-8 w-8 -ml-2 text-zinc-500">
                  <ArrowLeft className="w-4 h-4" />
                </Button>
                <DialogTitle>Histórico de Importações</DialogTitle>
              </div>
              <DialogDescription>
                Gerencie importações passadas e reverta-as se necessário.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 pt-4 max-h-[60vh] overflow-y-auto pr-2">
              {legacyOpeningBalanceTransactions.length > 0 && (
                <div className="p-3 rounded-xl border border-purple-200 dark:border-purple-800/60 bg-purple-50 dark:bg-purple-950/30 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-sm text-purple-900 dark:text-purple-300">
                      Saldos anteriores antigos (opcional)
                    </div>
                    <div className="text-xs text-purple-700 dark:text-purple-400 mt-0.5">
                      {legacyOpeningBalanceTransactions.length} lançamento(s) manual(is) de Saldo Anterior
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setIsCleanupOpen(true)}
                    className="h-8 px-2.5 text-xs gap-1.5 shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Assistente
                  </Button>
                </div>
              )}

              {invalidSaldoTransactions.length > 0 && (
                <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 flex items-center justify-between">
                  <div>
                    <div className="font-medium text-sm text-amber-900 dark:text-amber-300">
                      Lançamentos indevidos de saldo
                    </div>
                    <div className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
                      {invalidSaldoTransactions.length} itens ("Saldo do dia" / "Importação linha X")
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={handleDeleteInvalidSaldos}
                    className="h-8 px-2.5 text-xs gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Excluir todos ({invalidSaldoTransactions.length})
                  </Button>
                </div>
              )}

              {importHistory.length === 0 ? (
                <div className="text-center py-8 text-zinc-500 text-sm">
                  Nenhuma importação recente encontrada.
                </div>
              ) : (
                importHistory.map(history => (
                  <div key={history.importId} className="flex items-center justify-between p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900">
                    <div>
                      <div className="font-medium text-sm flex items-center gap-2">
                        {history.type === 'PDF' && <FileText className="w-4 h-4 text-primary" />}
                        {history.type === 'CSV' && <FileSpreadsheet className="w-4 h-4 text-green-500" />}
                        {history.type === 'OFX' && <FileText className="w-4 h-4 text-blue-500" />}
                        Importação {history.type}
                      </div>
                      <div className="text-xs text-zinc-500 mt-0.5">
                        {new Date(history.timestamp).toLocaleString()} • {history.count} itens
                      </div>
                    </div>
                    <Button 
                      variant="ghost" 
                      size="sm" 
                      onClick={() => handleDeleteImport(history.importId)}
                      className="text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                    >
                      <Trash2 className="w-4 h-4 mr-2" />
                      Desfazer
                    </Button>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>

    <OpeningBalanceCleanupDialog open={isCleanupOpen} onOpenChange={setIsCleanupOpen} />
    </>
  );
};

