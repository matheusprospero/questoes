'use strict';
/* =====================================================================
 * horarios-acesso.js — a porta da Grade de Horário
 *
 * A escola entra com e-mail e senha de uma conta do projeto Supabase PRÓPRIO
 * desta ferramenta (`config.js`). Só depois de entrar é que os scripts da
 * grade são carregados.
 *
 * ⚠️ É uma porta, não um cofre: o código da ferramenta é servido a qualquer
 * visitante e nada dela guarda dado em servidor — a planilha, a grade, as
 * versões e a disponibilidade ficam NESTE navegador. A conta serve para
 * saber quem é cliente. Quem cria e remove contas é o dono, no painel do
 * projeto (Authentication → Users), com o cadastro público DESLIGADO.
 * ⚠️ A sessão usa chave de armazenamento própria (`horarios-auth`): não se
 * mistura com a de nenhum outro site da mesma origem.
 * ===================================================================== */
(function () {
  const $ = s => document.querySelector(s);
  const esc = x => String(x == null ? '' : x)
    .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cfg = window.HORARIOS_CONFIG || {};
  const html = document.documentElement;
  html.classList.add('acesso-pendente');

  const porta = document.createElement('div');
  porta.id = 'acesso';
  porta.className = 'nao-imprime';
  document.body.appendChild(porta);

  function aviso(txt) {
    porta.innerHTML = '<div class="acesso-cartao"><h1>Grade de Horário</h1><p>' + esc(txt) + '</p></div>';
  }

  const SCRIPTS = ['horario-regra.js', 'horario-planilha.js', 'horario-escola.js', 'horario-envio.js'];
  function carregar(i, fim) {
    if (i >= SCRIPTS.length) return fim();
    const s = document.createElement('script');
    s.src = SCRIPTS[i];
    s.onload = () => carregar(i + 1, fim);
    s.onerror = () => aviso('Não foi possível carregar a ferramenta. Recarregue a página.');
    document.body.appendChild(s);
  }

  function liberar(email, cliente) {
    porta.remove();
    html.classList.remove('acesso-pendente');
    const barra = document.createElement('div');
    barra.id = 'acessoBarra';
    barra.className = 'nao-imprime';
    barra.innerHTML = '<span>' + esc(email) + '</span> <button type="button">Sair</button>';
    barra.querySelector('button').addEventListener('click', async () => {
      try { await cliente.auth.signOut(); } catch (e) {}
      location.reload();
    });
    document.body.appendChild(barra);
    carregar(0, () => {});
  }

  function formulario(cliente) {
    porta.innerHTML = '<form class="acesso-cartao" id="acessoForm"><h1>Grade de Horário</h1>'
      + '<p>Entre com a conta da sua escola.</p>'
      + '<label>E-mail<input type="email" id="acessoEmail" autocomplete="username" required></label>'
      + '<label>Senha<input type="password" id="acessoSenha" autocomplete="current-password" required></label>'
      + '<button type="submit" id="acessoEntrar">Entrar</button>'
      + '<p class="acesso-erro" id="acessoErro" role="alert"></p></form>';
    $('#acessoForm').addEventListener('submit', async ev => {
      ev.preventDefault();
      const bt = $('#acessoEntrar'), er = $('#acessoErro');
      bt.disabled = true; er.textContent = '';
      try {
        const { data, error } = await cliente.auth.signInWithPassword({
          email: $('#acessoEmail').value.trim(), password: $('#acessoSenha').value });
        if (error) throw error;
        liberar(data.user.email, cliente);
      } catch (e) {
        bt.disabled = false;
        er.textContent = /invalid|credentials/i.test(String(e.message))
          ? 'E-mail ou senha incorretos.' : 'Não foi possível entrar agora. Tente de novo.';
      }
    });
  }

  async function iniciar() {
    if (!cfg.url || !cfg.anonKey) { aviso('Acesso ainda não configurado.'); return; }
    if (!window.supabase || !window.supabase.createClient) { aviso('Não foi possível carregar o acesso.'); return; }
    const cliente = window.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: { storageKey: 'horarios-auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    });
    try {
      const { data } = await cliente.auth.getSession();
      if (data && data.session) {
        /* a conta ainda existe? Sem rede, vale a sessão guardada: nada aqui
         * depende do servidor, e a ferramenta é de uso offline */
        const r = await cliente.auth.getUser().catch(() => null);
        const recusou = r && r.error && r.error.status >= 400 && r.error.status < 500;
        if (!recusou) { liberar(data.session.user.email, cliente); return; }
        await cliente.auth.signOut().catch(() => {});
      }
    } catch (e) { /* cai no formulário */ }
    formulario(cliente);
  }
  iniciar();
})();
