import React, { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { X, Delete, ShieldCheck, KeyRound, Eye, ArrowLeft, Loader2, CheckCircle2, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { GoogleAuthProvider, reauthenticateWithPopup } from 'firebase/auth';

import { useAppStore } from '@/lib/store';
import { auth } from '@/lib/firebase';

interface PrivacyPasswordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

const maskEmail = (email?: string | null) => {
  if (!email || !email.includes('@')) return 'seu e-mail cadastrado';
  const [local, domain] = email.split('@');
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'•'.repeat(Math.max(3, local.length - visible.length))}@${domain}`;
};

const getPasswordClue = (pwd: string) => {
  const allDigits = /^\d+$/.test(pwd);
  const uniqueCount = new Set(pwd.split('')).size;
  const isSequential =
    '0123456789'.includes(pwd) ||
    '9876543210'.includes(pwd);

  if (pwd === '0000') {
    return 'Confirme sua identidade abaixo para visualizar sua senha atual ou criar uma nova.';
  }
  if (uniqueCount === 1) {
    return `Senha de ${pwd.length} ${allDigits ? 'dígitos' : 'caracteres'} iguais.`;
  }
  if (isSequential) {
    return `Senha de ${pwd.length} dígitos em sequência numérica.`;
  }
  if (uniqueCount < pwd.length) {
    return `Senha de ${pwd.length} ${allDigits ? 'dígitos' : 'caracteres'} com repetição de dígito.`;
  }
  return `Senha personalizada de ${pwd.length} ${allDigits ? 'dígitos' : 'caracteres'} distintos.`;
};

export const PrivacyPasswordDialog = ({ open, onOpenChange, onSuccess }: PrivacyPasswordDialogProps) => {
  const { userSettings, updateUserSettings } = useAppStore();
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'unlock' | 'reset_current' | 'reset_new' | 'forgot'>('unlock');
  const [isVerifyingIdentity, setIsVerifyingIdentity] = useState(false);
  const [identityVerified, setIdentityVerified] = useState(false);
  const [showEmailFallback, setShowEmailFallback] = useState(false);
  const [emailInput, setEmailInput] = useState('');

  const currentStoredPassword = userSettings.privacyPassword || '0000';

  const handleNumberClick = (num: string) => {
    if (mode === 'forgot') return;
    if (password.length < 4) {
      const nextPassword = password + num;
      setPassword(nextPassword);

      if (nextPassword.length === 4) {
        if (mode === 'unlock') {
          if (nextPassword === currentStoredPassword) {
            onSuccess();
            setPassword('');
            onOpenChange(false);
          } else {
            toast.error('Senha incorreta');
            setTimeout(() => setPassword(''), 500);
          }
        } else if (mode === 'reset_current') {
          if (nextPassword === currentStoredPassword) {
            setMode('reset_new');
            setPassword('');
            toast.success('Digite a nova senha');
          } else {
            toast.error('Senha atual incorreta');
            setTimeout(() => setPassword(''), 500);
          }
        } else if (mode === 'reset_new') {
          updateUserSettings({ privacyPassword: nextPassword });
          toast.success('Senha alterada com sucesso!');
          setMode('unlock');
          setPassword('');
        }
      }
    }
  };

  const handleForgot = () => {
    setMode('forgot');
    setPassword('');
    setIdentityVerified(false);
    setShowEmailFallback(false);
    setEmailInput('');
  };

  const handleGoogleVerify = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser || (auth as any).isDummy) {
      if ((auth as any).isDummy) {
        setIdentityVerified(true);
        toast.success('Identidade confirmada!');
      } else {
        toast.error('Nenhum usuário conectado.');
      }
      return;
    }

    const hasGoogleProvider = currentUser.providerData?.some(p => p.providerId === 'google.com');
    if (!hasGoogleProvider) {
      setShowEmailFallback(true);
      return;
    }

    setIsVerifyingIdentity(true);
    try {
      const provider = new GoogleAuthProvider();
      if (currentUser.email) {
        provider.setCustomParameters({
          login_hint: currentUser.email,
          prompt: 'select_account',
        });
      }
      await reauthenticateWithPopup(currentUser, provider);
      setIdentityVerified(true);
      toast.success('Identidade confirmada com sucesso!');
    } catch (error: any) {
      const code = error?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        toast.info('Verificação cancelada.');
      } else if (code === 'auth/user-mismatch') {
        toast.error('Selecione a mesma conta Google usada no login.');
      } else {
        setShowEmailFallback(true);
        toast.info('Não foi possível abrir o popup do Google. Confirme seu e-mail abaixo.');
      }
    } finally {
      setIsVerifyingIdentity(false);
    }
  };

  const handleEmailVerify = (e: React.FormEvent) => {
    e.preventDefault();
    const userEmail = auth.currentUser?.email;
    if (!userEmail) {
      toast.error('E-mail da conta não encontrado.');
      return;
    }
    if (emailInput.trim().toLowerCase() === userEmail.trim().toLowerCase()) {
      setIdentityVerified(true);
      toast.success('Identidade confirmada com sucesso!');
    } else {
      toast.error('O e-mail digitado não corresponde à conta conectada.');
    }
  };

  const handleDelete = () => {
    if (mode === 'forgot') return;
    setPassword(prev => prev.slice(0, -1));
  };

  useEffect(() => {
    if (!open) {
      setPassword('');
      setMode('unlock');
      setIdentityVerified(false);
      setShowEmailFallback(false);
      setEmailInput('');
      setIsVerifyingIdentity(false);
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (mode === 'forgot') return;
      if (e.key >= '0' && e.key <= '9') {
        handleNumberClick(e.key);
      } else if (e.key === 'Backspace') {
        handleDelete();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, password, currentStoredPassword, mode]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="sm:max-w-[360px] p-0 bg-[#2C2C2E] text-white border-none rounded-[2.5rem] overflow-hidden">
        <div className="p-8 space-y-6">
          <div className="flex flex-col items-center gap-4">
            <button 
              className="w-16 h-16 rounded-full bg-purple-100 dark:bg-purple-900/30 flex items-center justify-center text-purple-600 hover:bg-purple-200 dark:hover:bg-purple-900/50 transition-colors"
              onClick={() => onOpenChange(false)}
            >
              {mode === 'forgot' ? <KeyRound className="w-8 h-8" /> : <X className="w-8 h-8" />}
            </button>
            <div className="text-center">
              <DialogTitle className="text-xl font-bold">
                {mode === 'unlock'
                  ? 'Digite sua senha'
                  : mode === 'reset_current'
                    ? 'Senha Atual'
                    : mode === 'reset_new'
                      ? 'Nova Senha'
                      : 'Recuperar Senha'}
              </DialogTitle>
              <p className="text-sm text-zinc-400 mt-1">
                {mode === 'unlock'
                  ? 'Para exibir os valores do sistema'
                  : mode === 'reset_current'
                    ? 'Confirme sua senha atual'
                    : mode === 'reset_new'
                      ? 'Escolha uma nova senha de 4 dígitos'
                      : identityVerified
                        ? 'Identidade verificada com segurança'
                        : 'Confirme sua identidade para lembrar ou redefinir'}
              </p>
            </div>
          </div>

          {mode === 'forgot' ? (
            <div className="space-y-4">
              {!identityVerified ? (
                <>
                  <div className="p-4 rounded-2xl bg-zinc-800/70 border border-zinc-700/70 space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-purple-400 uppercase tracking-wider">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      Dica da sua senha
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      {getPasswordClue(currentStoredPassword)}
                    </p>
                  </div>

                  <Button
                    type="button"
                    className="w-full h-12 rounded-2xl bg-purple-600 hover:bg-purple-700 text-white font-semibold gap-2"
                    onClick={handleGoogleVerify}
                    disabled={isVerifyingIdentity}
                  >
                    {isVerifyingIdentity ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Verificando conta...
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-5 h-5" />
                        Confirmar com Google
                      </>
                    )}
                  </Button>

                  {showEmailFallback && (
                    <form onSubmit={handleEmailVerify} className="space-y-2.5 pt-2 border-t border-zinc-800">
                      <p className="text-xs text-zinc-400 flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                        Digite o e-mail: <span className="text-zinc-200 font-medium">{maskEmail(auth.currentUser?.email)}</span>
                      </p>
                      <Input
                        type="email"
                        placeholder="Digite seu e-mail completo"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        className="h-11 rounded-xl bg-zinc-800 border-zinc-700 text-white placeholder:text-zinc-500"
                        required
                      />
                      <Button
                        type="submit"
                        variant="secondary"
                        className="w-full h-10 rounded-xl bg-zinc-700 hover:bg-zinc-600 text-white font-medium"
                      >
                        Verificar E-mail
                      </Button>
                    </form>
                  )}
                </>
              ) : (
                <div className="space-y-4">
                  <div className="p-5 rounded-2xl bg-zinc-800/80 border border-purple-500/30 text-center space-y-3">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                      <CheckCircle2 className="w-4 h-4" />
                      Sua senha de exibição é
                    </div>
                    <div className="flex justify-center gap-2.5">
                      {currentStoredPassword.split('').map((char, idx) => (
                        <div
                          key={idx}
                          className="w-11 h-12 rounded-xl bg-zinc-900 border border-purple-500/40 flex items-center justify-center text-2xl font-bold text-white"
                        >
                          {char}
                        </div>
                      ))}
                    </div>
                  </div>

                  <Button
                    type="button"
                    className="w-full h-12 rounded-2xl bg-purple-600 hover:bg-purple-700 text-white font-semibold gap-2"
                    onClick={() => {
                      onSuccess();
                      setPassword('');
                      setMode('unlock');
                      setIdentityVerified(false);
                      onOpenChange(false);
                    }}
                  >
                    <Eye className="w-4 h-4" />
                    Mostrar Valores Agora
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    className="w-full text-purple-400 hover:text-purple-300 hover:bg-zinc-800 rounded-xl font-medium"
                    onClick={() => {
                      setMode('reset_new');
                      setPassword('');
                      setIdentityVerified(false);
                    }}
                  >
                    Criar Nova Senha
                  </Button>
                </div>
              )}

              <div className="pt-2 border-t border-zinc-800">
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full text-zinc-400 hover:text-white gap-2 text-sm"
                  onClick={() => {
                    setMode('unlock');
                    setPassword('');
                    setIdentityVerified(false);
                    setShowEmailFallback(false);
                  }}
                >
                  <ArrowLeft className="w-4 h-4" />
                  Voltar para digitar senha
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex justify-center gap-4">
                {[0, 1, 2, 3].map(i => (
                  <div 
                    key={i}
                    className={`w-4 h-4 rounded-full border-2 border-purple-600 transition-all duration-200 ${
                      password.length > i ? 'bg-purple-600 scale-110' : 'bg-transparent'
                    }`}
                  />
                ))}
              </div>

              <div className="grid grid-cols-3 gap-4">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(num => (
                  <Button
                    key={num}
                    variant="ghost"
                    className="h-16 text-2xl font-bold rounded-2xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    onClick={() => handleNumberClick(num)}
                  >
                    {num}
                  </Button>
                ))}
                <div />
                <Button
                  variant="ghost"
                  className="h-16 text-2xl font-bold rounded-2xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  onClick={() => handleNumberClick('0')}
                >
                  0
                </Button>
                <Button
                  variant="ghost"
                  className="h-16 flex items-center justify-center rounded-2xl hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500"
                  onClick={handleDelete}
                >
                  <Delete className="w-6 h-6" />
                </Button>
              </div>

              <div className="flex flex-col gap-2 pt-4 border-t border-zinc-100 dark:border-zinc-800">
                <Button 
                  variant="ghost" 
                  className="text-purple-600 font-medium"
                  onClick={() => {
                    setMode(mode === 'unlock' ? 'reset_current' : 'unlock');
                    setPassword('');
                  }}
                >
                  {mode === 'unlock' ? 'Redefinir Senha' : 'Cancelar Redefinição'}
                </Button>
                <Button 
                  variant="ghost" 
                  className="text-zinc-400 text-xs"
                  onClick={handleForgot}
                >
                  Esqueci a Senha
                </Button>
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
