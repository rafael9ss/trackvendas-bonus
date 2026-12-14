import { useState, type FormEvent } from "react";
import { ArrowRight, BarChart3, Check, LockKeyhole, ShieldCheck, Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Brand } from "../components/Brand";
import { hasSupabaseConfig, supabase } from "../lib/supabase";

const demoMode = import.meta.env.VITE_DEMO_MODE === "true";

/** O Supabase responde em inglês; traduz o que a pessoa consegue resolver. */
function explain(message: string) {
  if (/invalid login credentials/i.test(message)) return "E-mail ou senha incorretos.";
  if (/rate limit|too many/i.test(message)) return "Muitas tentativas. Espere um minuto e tente de novo.";
  if (/fetch/i.test(message)) return "Sem conexão com o banco. Confira a internet e, no Supabase, se o projeto está pausado.";
  return message;
}

export function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!hasSupabaseConfig && demoMode) {
      navigate("/resumo");
      return;
    }
    if (!hasSupabaseConfig || !supabase) { setError("O painel ainda não foi instalado. Rode npm run instalar."); return; }
    setLoading(true);
    const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (authError) setError(explain(authError.message));
    else navigate("/resumo");
  }

  return (
    <main className="auth-page">
      <section className="auth-story">
        <div className="auth-story__grid" />
        <Brand />
        <div className="auth-story__content">
          <span className="auth-story__badge"><Sparkles size={14} /> Sua operação em uma única leitura</span>
          <h1>Saiba qual anúncio <em>coloca dinheiro</em> no caixa.</h1>
          <p>Gastos, vendas e atribuição cruzados sem planilhas, ruído ou mensalidades de ferramenta.</p>
          <div className="auth-proof">
            <div><BarChart3 size={19} /><span><strong>Meta + vendas</strong><small>Visão até o anúncio</small></span></div>
            <div><ShieldCheck size={19} /><span><strong>Dados sob controle</strong><small>Seu banco, suas chaves</small></span></div>
          </div>
        </div>
        <div className="auth-story__signal"><i /><span>Rastreamento ativo</span><strong>99,9%</strong></div>
      </section>
      <section className="auth-form-wrap">
        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="auth-form__icon"><LockKeyhole size={21} /></div>
          <span className="eyebrow">Acesso privado</span>
          <h2>Entre no TrackVendas</h2>
          <p>{demoMode && !hasSupabaseConfig ? "Explore o modo demonstração." : "Use suas credenciais para acessar sua operação."}</p>
          <label>E-mail<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="voce@empresa.com" required={hasSupabaseConfig} /></label>
          <label>Senha<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="••••••••" required={hasSupabaseConfig} /></label>
          {error ? <div className="form-error">{error}</div> : null}
          <button className="button button--primary button--wide" type="submit" disabled={loading}>{loading ? "Entrando..." : demoMode && !hasSupabaseConfig ? "Explorar demonstração" : "Entrar"}<ArrowRight size={17} /></button>
          <div className="auth-form__secure"><Check size={13} /> Sessão protegida pelo Supabase Auth</div>
        </form>
      </section>
    </main>
  );
}
