import { Transaction, Category } from '../types';

export async function getSpendingInsights(transactions: Transaction[], categories: Category[]): Promise<string> {
  try {
    const response = await fetch('/api/gemini/spending-insights', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transactions, categories }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return data.error || 'Ocorreu um erro ao gerar seus insights. Tente novamente mais tarde.';
    }

    return data.text || 'Não foi possível gerar insights no momento.';
  } catch (error) {
    console.error('Error generating insights:', error);
    return 'Ocorreu um erro ao gerar seus insights. Tente novamente mais tarde.';
  }
}

export async function autoCategorizeTransaction(
  description: string,
  amount: number,
  categories: Category[],
  recentTransactions: Transaction[] = []
): Promise<string | null> {
  try {
    const response = await fetch('/api/gemini/auto-categorize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description, amount, categories, recentTransactions }),
    });

    if (!response.ok) {
      return null;
    }

    const data = await response.json();
    return data.categoryId || null;
  } catch (error) {
    console.error('Error categorizing transaction:', error);
    return null;
  }
}

export async function searchSystem(query: string, context: any): Promise<string> {
  try {
    const response = await fetch('/api/gemini/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, context }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return data.error || 'Ocorreu um erro ao processar sua busca.';
    }

    return data.text || 'Nenhum resultado encontrado.';
  } catch (error) {
    console.error('Error in system search:', error);
    return 'Ocorreu um erro ao processar sua busca.';
  }
}

export interface ParsedPdfResult {
  transactions: any[];
  openingBalance?: {
    amount: number;
    referenceDate?: string;
    description?: string;
  } | null;
  statementMonth?: string | null;
}

export async function parsePdfTransactions(base64Pdf: string, categories: Category[]): Promise<ParsedPdfResult> {
  const response = await fetch('/api/gemini/parse-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base64Pdf, categories }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Erro ao analisar o extrato PDF pela IA.');
  }

  return {
    transactions: Array.isArray(data.transactions) ? data.transactions : [],
    openingBalance: data.openingBalance || null,
    statementMonth: data.statementMonth || null,
  };
}

export async function deduplicateTransactions(newTransactions: any[], existingTransactions: any[]): Promise<any[]> {
  const localFallback = () => {
    const normalize = (text: string) => (text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return newTransactions.filter(newTrans => {
      const isDuplicate = existingTransactions.some(existingTrans => {
        const newDate = new Date(newTrans.date).toDateString();
        const existDate = new Date(existingTrans.date).toDateString();
        if (newDate === existDate && Math.abs(newTrans.amount - existingTrans.amount) < 0.001) {
          const desc1 = normalize(newTrans.description);
          const desc2 = normalize(existingTrans.description);
          return desc1 === desc2 || desc1.includes(desc2) || desc2.includes(desc1);
        }
        return false;
      });
      return !isDuplicate;
    });
  };

  try {
    if (newTransactions.length === 0) return [];
    if (existingTransactions.length === 0) return newTransactions;

    const response = await fetch('/api/gemini/deduplicate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newTransactions, existingTransactions }),
    });

    if (!response.ok) {
      return localFallback();
    }

    const data = await response.json();
    const nonDuplicateIds = new Set(Array.isArray(data.nonDuplicateIds) ? data.nonDuplicateIds : []);
    return newTransactions.filter(t => nonDuplicateIds.has(t.id));
  } catch (error) {
    console.error('Error deduplicating transactions:', error);
    return localFallback();
  }
}

export async function detectGender(name: string): Promise<'male' | 'female' | 'neutral'> {
  try {
    const response = await fetch('/api/gemini/detect-gender', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });

    if (!response.ok) {
      return 'neutral';
    }

    const data = await response.json();
    const result = String(data.gender || 'neutral').trim().toLowerCase();
    if (['male', 'female', 'neutral'].includes(result)) {
      return result as 'male' | 'female' | 'neutral';
    }
    return 'neutral';
  } catch (error) {
    console.error('Error detecting gender:', error);
    return 'neutral';
  }
}
