import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let aiInstance: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

function getAI(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  if (!aiInstance || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    aiInstance = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiInstance;
}

function isTransientGeminiError(error: unknown): boolean {
  const errObj = error as { status?: number; code?: number; message?: string } | undefined;
  const status = errObj?.status || errObj?.code;
  const msg = String(errObj?.message || error || '').toLowerCase();
  return (
    status === 503 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 504 ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('resource_exhausted') ||
    msg.includes('overloaded') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout')
  );
}

async function generateWithFallback(
  ai: GoogleGenAI,
  options: {
    primaryModel: string;
    fallbackModel?: string;
    contents: any;
    config?: Record<string, any>;
    fallbackThinkingLevel?: ThinkingLevel;
  }
) {
  const { primaryModel, fallbackModel = 'gemini-3.1-flash-lite', contents, config, fallbackThinkingLevel = ThinkingLevel.LOW } = options;

  try {
    return await ai.models.generateContent({
      model: primaryModel,
      contents,
      config,
    });
  } catch (firstError) {
    if (!isTransientGeminiError(firstError)) {
      throw firstError;
    }

    console.warn(`Primary model ${primaryModel} transient error, retrying with fallback ${fallbackModel}...`);
    await new Promise((r) => setTimeout(r, 400));

    const fallbackConfig = config ? { ...config } : undefined;
    if (fallbackConfig && fallbackConfig.thinkingConfig) {
      fallbackConfig.thinkingConfig = { thinkingLevel: fallbackThinkingLevel };
    }

    try {
      return await ai.models.generateContent({
        model: fallbackModel,
        contents,
        config: fallbackConfig,
      });
    } catch (secondError) {
      if (!isTransientGeminiError(secondError)) {
        throw secondError;
      }
      await new Promise((r) => setTimeout(r, 800));
      return await ai.models.generateContent({
        model: fallbackModel,
        contents,
        config: fallbackConfig,
      });
    }
  }
}

function formatGeminiError(error: unknown): { status: number; message: string } {
  const errObj = error as { status?: number; code?: number; message?: string } | undefined;
  const status = errObj?.status || errObj?.code || 500;
  const msg = String(errObj?.message || error || '');

  if (status === 403 || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID') || (status === 400 && msg.toLowerCase().includes('api key'))) {
    return {
      status: 403,
      message: 'Chave da API Gemini inválida ou sem permissão. Verifique a chave em Settings > Secrets.',
    };
  }
  if (status === 503 || msg.includes('UNAVAILABLE') || msg.toLowerCase().includes('high demand')) {
    return {
      status: 503,
      message: 'O serviço de IA está com alta demanda no momento. Tente novamente em alguns segundos.',
    };
  }
  if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Limite de requisições da API Gemini atingido. Tente novamente em instantes ou verifique seu plano em Settings > Secrets.',
    };
  }
  if (status === 404 || msg.includes('NOT_FOUND')) {
    return {
      status: 404,
      message: 'Modelo de IA não encontrado no servidor.',
    };
  }
  return {
    status: 500,
    message: 'Ocorreu um erro ao processar sua solicitação com a IA. Tente novamente mais tarde.',
  };
}

const app = express();

app.use(express.json({ limit: '25mb' }));

  app.post('/api/gemini/spending-insights', async (req, res) => {
    try {
      const { transactions, categories } = req.body ?? {};
      if (!Array.isArray(transactions) || !Array.isArray(categories)) {
        res.status(400).json({ error: 'Parâmetros inválidos: transactions e categories devem ser listas.' });
        return;
      }

      const ai = getAI();
      if (!ai) {
        res.status(503).json({ error: 'Configuração de IA ausente. Configure GEMINI_API_KEY em Settings > Secrets.' });
        return;
      }

      const prompt = `
      Analise as seguintes transações financeiras e forneça insights acionáveis para otimização de gastos.
      Seja direto, encorajador e dê 2 a 3 dicas práticas baseadas nos dados.
      
      Transações:
      ${JSON.stringify(transactions)}
      
      Categorias:
      ${JSON.stringify(categories)}
    `;

      const response = await generateWithFallback(ai, {
        primaryModel: 'gemini-4-hydrogen',
        fallbackModel: 'gemini-3.1-flash-lite',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction: 'Você é um consultor financeiro pessoal experiente e amigável, focado em ajudar o usuário a economizar dinheiro e atingir seus objetivos financeiros.',
        },
      });

      res.json({ text: response.text || 'Não foi possível gerar insights no momento.' });
    } catch (error) {
      console.error('Error generating insights:', error);
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/gemini/auto-categorize', async (req, res) => {
    try {
      const { description, amount, categories, recentTransactions = [] } = req.body ?? {};
      if (typeof description !== 'string' || !description.trim() || typeof amount !== 'number' || !Array.isArray(categories)) {
        res.status(400).json({ error: 'Parâmetros inválidos para categorização.' });
        return;
      }

      const ai = getAI();
      if (!ai) {
        res.status(503).json({ error: 'Configuração de IA ausente. Configure GEMINI_API_KEY em Settings > Secrets.' });
        return;
      }

      const safeRecent = Array.isArray(recentTransactions) ? recentTransactions.slice(-50) : [];

      const prompt = `
      Dada a descrição de uma transação financeira e o valor, determine a categoria mais apropriada da lista fornecida.
      Aprenda com as transações anteriores do usuário para melhorar a precisão.
      Retorne APENAS o ID da categoria, ou nulo se nenhuma se aplicar.
      
      Nova Transação:
      Descrição: "${description}"
      Valor: ${amount}
      
      Categorias disponíveis:
      ${JSON.stringify(categories.map((c: any) => ({ id: c.id, name: c.name, type: c.type })))}

      Histórico de Transações do Usuário (use como exemplo):
      ${JSON.stringify(safeRecent.map((t: any) => ({ description: t.description, amount: t.amount, categoryId: t.categoryId })))}
    `;

      const response = await generateWithFallback(ai, {
        primaryModel: 'gemini-3.1-flash-lite',
        fallbackModel: 'gemini-4-hydrogen',
        contents: prompt,
        fallbackThinkingLevel: ThinkingLevel.LOW,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              categoryId: {
                type: Type.STRING,
                description: 'O ID da categoria escolhida, ou null se nenhuma for adequada.',
              },
            },
          },
        },
      });

      const result = JSON.parse(response.text || '{}');
      res.json({ categoryId: result.categoryId || null });
    } catch (error) {
      console.error('Error categorizing transaction:', error);
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/gemini/search', async (req, res) => {
    try {
      const { query, context } = req.body ?? {};
      if (typeof query !== 'string' || !query.trim()) {
        res.status(400).json({ error: 'A consulta de busca não pode estar vazia.' });
        return;
      }

      const ai = getAI();
      if (!ai) {
        res.status(503).json({ error: 'Sistema de busca indisponível. Configure GEMINI_API_KEY em Settings > Secrets.' });
        return;
      }

      const safeContext = context && typeof context === 'object' ? context : {};

      const prompt = `
      O usuário está fazendo uma busca ou pergunta sobre o sistema financeiro "Dindin".
      Sua tarefa é responder à pergunta ou fornecer informações relevantes com base no contexto fornecido.
      
      Contexto do Sistema:
      - Data atual: ${new Date().toISOString().split('T')[0]}
      - Transações recentes: ${JSON.stringify(Array.isArray(safeContext.transactions) ? safeContext.transactions.slice(0, 60) : [])}
      - Categorias: ${JSON.stringify(safeContext.categories ?? [])}
      - Metas: ${JSON.stringify(safeContext.goals ?? [])}
      - Configurações: ${JSON.stringify(safeContext.userSettings ?? {})}
      
      Pergunta/Busca: "${query}"
      
      Responda de forma concisa e útil em português do Brasil. Se for uma dúvida sobre o funcionamento, explique como usar o recurso.
      Se for uma busca por dados, resuma o que encontrou.
    `;

      const response = await generateWithFallback(ai, {
        primaryModel: 'gemini-4-hydrogen',
        fallbackModel: 'gemini-3.1-flash-lite',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'Você é o assistente inteligente do Dindin, um app de finanças pessoais. Você ajuda os usuários a encontrar informações nos dados fornecidos e a entender os recursos do app. Sobre a senha de exibição: novas contas já iniciam com valores visíveis e senha padrão 0000 registrada no perfil (sem exigir cadastro prévio); ao ocultar e clicar para mostrar valores, basta digitar 0000 na janela "Digite sua senha" ou clicar em "Redefinir Senha", "Esqueci a Senha" (com confirmação Google) ou alterar no "Perfil do Usuário".',
        },
      });

      res.json({ text: response.text || 'Nenhum resultado encontrado.' });
    } catch (error) {
      console.error('Error in system search:', error);
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/gemini/parse-pdf', async (req, res) => {
    try {
      const { base64Pdf, categories } = req.body ?? {};
      if (typeof base64Pdf !== 'string' || !base64Pdf.trim() || !Array.isArray(categories)) {
        res.status(400).json({ error: 'Arquivo PDF ou categorias inválidos.' });
        return;
      }

      const ai = getAI();
      if (!ai) {
        res.status(503).json({ error: 'Configuração de IA ausente. Configure GEMINI_API_KEY em Settings > Secrets.' });
        return;
      }

      const prompt = `
      Analise o documento PDF anexado, que é um extrato ou fatura financeira.
      Extraia todas as transações financeiras e, se presente, o Saldo Anterior / Saldo Inicial do extrato.
      
      Regras:
      1. Extraia a data no formato YYYY-MM-DD. Muitos extratos mostram apenas DD/MM. Você OBRIGATORIAMENTE deve encontrar o ano correspondente na fatura (como data de vencimento, ou período da fatura) para preencher corretamente o YYYY. Caso não ache o ano no contexto, assuma o ano atual. (nunca coloque anos antigos como 2014, 2016 se não estiver no documento).
      2. Extraia a descrição da transação.
      3. Extraia o valor como número (no nosso sistema usamos SEMPRE valor ABSOLUTO POSITIVO em "transactions" e o tipo indica se é receita ou despesa: "income" ou "expense"). Pagamentos de faturas, transferências de saída, compras: "expense". Recebimentos, salários: "income".
      4. Tente mapear para a categoria mais adequada (use o categoryId) com base no nome e tipo da categoria. Se nenhuma se aplicar, deixe null.
      5. IMPORTANTE SOBRE SALDOS:
         - NÃO inclua linhas informativas de "SALDO DO DIA", "SALDO FINAL", "SALDO ATUAL", "SALDO BLOQUEADO" ou "RESUMO DO DIA" dentro de "transactions".
         - Se o extrato possuir uma linha de "SALDO ANTERIOR", "SALDO DO MÊS ANTERIOR" ou "SALDO INICIAL" (muitas vezes datada do último dia do mês anterior, ex: 30/10/2026 em um extrato de novembro), NÃO a inclua dentro de "transactions". Em vez disso, preencha "openingBalance" com: "amount" (número absoluto), "isNegative" (true se for negativo/devedor/"D", senão false), "referenceDate" ("YYYY-MM-DD" ou data original), e "description" (ex: "SALDO ANTERIOR"). Se não houver saldo anterior explícito, omita ou retorne openingBalance com description vazia.
         - Preencha "statementMonth" no formato "YYYY-MM" com o mês principal de referência das movimentações do extrato (se identificável).
      
      Categorias disponíveis:
      ${JSON.stringify(categories.map((c: any) => ({ id: c.id, name: c.name, type: c.type })))}
    `;

      const response = await generateWithFallback(ai, {
        primaryModel: 'gemini-4-hydrogen',
        fallbackModel: 'gemini-3.1-flash-lite',
        contents: [
          { text: prompt },
          { inlineData: { data: base64Pdf, mimeType: 'application/pdf' } },
        ],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              statementMonth: { type: Type.STRING },
              openingBalance: {
                type: Type.OBJECT,
                properties: {
                  amount: { type: Type.NUMBER },
                  isNegative: { type: Type.BOOLEAN },
                  referenceDate: { type: Type.STRING },
                  description: { type: Type.STRING },
                },
              },
              transactions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    date: { type: Type.STRING },
                    description: { type: Type.STRING },
                    amount: { type: Type.NUMBER },
                    type: { type: Type.STRING, enum: ['income', 'expense'] },
                    categoryId: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      });

      let result: any[] = [];
      let openingBalance: { amount: number; referenceDate?: string; description?: string } | null = null;
      let statementMonth: string | null = null;

      try {
        const parsed = JSON.parse(response.text || '{}');
        if (Array.isArray(parsed)) {
          result = parsed;
        } else if (parsed && typeof parsed === 'object') {
          result = Array.isArray(parsed.transactions) ? parsed.transactions : [];
          if (typeof parsed.statementMonth === 'string' && /^\d{4}-\d{2}$/.test(parsed.statementMonth.trim())) {
            statementMonth = parsed.statementMonth.trim();
          }
          if (parsed.openingBalance && typeof parsed.openingBalance.amount === 'number' && !isNaN(parsed.openingBalance.amount)) {
            const hasDesc = typeof parsed.openingBalance.description === 'string' && parsed.openingBalance.description.trim().length > 0;
            if (hasDesc || parsed.openingBalance.amount !== 0) {
              const isNeg = Boolean(parsed.openingBalance.isNegative) || parsed.openingBalance.amount < 0;
              const signedAmount = isNeg ? -Math.abs(parsed.openingBalance.amount) : Math.abs(parsed.openingBalance.amount);
              openingBalance = {
                amount: signedAmount,
                referenceDate: typeof parsed.openingBalance.referenceDate === 'string' ? parsed.openingBalance.referenceDate.trim() : undefined,
                description: hasDesc ? parsed.openingBalance.description.trim() : 'SALDO ANTERIOR',
              };
            }
          }
        }
      } catch {
        result = [];
      }

      res.json({ transactions: result, openingBalance, statementMonth });
    } catch (error) {
      console.error('Error parsing PDF transactions:', error);
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/gemini/deduplicate', async (req, res) => {
    try {
      const { newTransactions, existingTransactions } = req.body ?? {};
      if (!Array.isArray(newTransactions) || !Array.isArray(existingTransactions)) {
        res.status(400).json({ error: 'Parâmetros inválidos para deduplicação.' });
        return;
      }

      if (newTransactions.length === 0) {
        res.json({ nonDuplicateIds: [] });
        return;
      }
      if (existingTransactions.length === 0) {
        res.json({ nonDuplicateIds: newTransactions.map((t: any) => t.id) });
        return;
      }

      const ai = getAI();
      if (!ai) {
        res.status(503).json({ error: 'Configuração de IA ausente. Configure GEMINI_API_KEY em Settings > Secrets.' });
        return;
      }

      const prompt = `
      Você receberá uma lista de "Novas Transações" e uma lista de "Transações Existentes".
      Seu objetivo é identificar e remover as "Novas Transações" que já estão presentes (são duplicadas) nas "Transações Existentes".
      
      Regras para identificar uma transação duplicada:
      1. A data cronológica deve ser a mesma (mesmo dia).
      2. O valor (amount) deve ser idêntico ou extremamente próximo.
      3. A descrição pode não ser idêntica, mas deve ser semelhante semanticamente (por exemplo: "Criarte Laser" e "Criarte Laser</MEMO>" ou "PAGAMENTO XYZ" e "PAGAMENTO XYZ 01").

      Retorne APENAS um array de "Novas Transações" que NÃO SÃO duplicadas (ou seja, apenas as transações realmente novas).
      
      Novas Transações (apenas os IDs serão retornados por você):
      ${JSON.stringify(newTransactions)}

      Transações Existentes para comparação:
      ${JSON.stringify(existingTransactions)}
    `;

      const response = await generateWithFallback(ai, {
        primaryModel: 'gemini-4-hydrogen',
        fallbackModel: 'gemini-3.1-flash-lite',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
              },
            },
          },
        },
      });

      const result = JSON.parse(response.text || '[]');
      const nonDuplicateIds = Array.isArray(result) ? result.map((t: any) => t.id) : [];
      res.json({ nonDuplicateIds });
    } catch (error) {
      console.error('Error deduplicating transactions:', error);
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/gemini/detect-gender', async (req, res) => {
    try {
      const { name } = req.body ?? {};
      if (typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'Nome inválido.' });
        return;
      }

      const ai = getAI();
      if (!ai) {
        res.status(503).json({ error: 'Configuração de IA ausente. Configure GEMINI_API_KEY em Settings > Secrets.' });
        return;
      }

      const prompt = `
      Determine o gênero do nome "${name.trim().slice(0, 100)}".
      Responda apenas com 'male', 'female' ou 'neutral'.
    `;

      const response = await generateWithFallback(ai, {
        primaryModel: 'gemini-3.1-flash-lite',
        fallbackModel: 'gemini-4-hydrogen',
        contents: prompt,
        fallbackThinkingLevel: ThinkingLevel.LOW,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      });

      const result = response.text?.trim().toLowerCase() || 'neutral';
      const gender = ['male', 'female', 'neutral'].includes(result) ? result : 'neutral';
      res.json({ gender });
    } catch (error) {
      console.error('Error detecting gender:', error);
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

if (!process.env.VERCEL) {
  if (process.env.NODE_ENV !== 'production') {
    import('vite').then(async ({ createServer: createViteServer }) => {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    });
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Endpoint não encontrado.' });
        return;
      }
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

export default app;
