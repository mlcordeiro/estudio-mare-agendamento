// Painel do dono: agenda do dia, bloqueios e serviços.
(function () {
  'use strict';

  const { $, h, formatarPreco, formatarDuracao, diaCompleto, aviso, api } = window.U;

  // ---------- Sessão ----------
  // sessionStorage: ao fechar a aba, o dono precisa entrar de novo
  const guardar = {
    ler() {
      try { return sessionStorage.getItem('mare_token'); } catch { return null; }
    },
    gravar(token) {
      try { sessionStorage.setItem('mare_token', token); } catch { /* sem armazenamento */ }
    },
    apagar() {
      try { sessionStorage.removeItem('mare_token'); } catch { /* sem armazenamento */ }
    }
  };

  let token = guardar.ler();

  // Chamadas autenticadas: se a sessão expirou, volta para a tela de entrada
  async function chamar(rota, opcoes = {}) {
    try {
      return await api(rota, { ...opcoes, token });
    } catch (e) {
      if (e.status === 401 && token) {
        sair('Sua sessão expirou. Entre de novo.');
      }
      throw e;
    }
  }

  function mostrarTela(logado) {
    $('#tela-login').hidden = logado;
    $('#tela-painel').hidden = !logado;
  }

  function sair(mensagem) {
    token = null;
    guardar.apagar();
    mostrarTela(false);
    const erro = $('#erro-login');
    erro.textContent = mensagem || '';
    erro.hidden = !mensagem;
    $('#senha').value = '';
    $('#senha').focus();
  }

  $('#form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const botao = $('#btn-entrar');
    const erro = $('#erro-login');
    erro.hidden = true;
    botao.disabled = true;
    try {
      const { token: novo } = await api('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ senha: $('#senha').value })
      });
      token = novo;
      guardar.gravar(token);
      $('#senha').value = '';
      entrar();
    } catch (err) {
      erro.textContent = err.message;
      erro.hidden = false;
    } finally {
      botao.disabled = false;
    }
  });

  $('#btn-sair').addEventListener('click', () => sair());

  // ---------- Diálogos ----------
  document.querySelectorAll('[data-fechar]').forEach((b) =>
    b.addEventListener('click', () => b.closest('dialog').close())
  );
  document.querySelectorAll('dialog').forEach((d) =>
    d.addEventListener('click', (e) => {
      if (e.target === d) d.close();
    })
  );

  // Confirmação reutilizável: devolve uma promessa com true (confirmou) ou false
  function confirmar({ titulo, texto, botao }) {
    const dlg = $('#dlg-confirma');
    $('#dlg-confirma-titulo').textContent = titulo;
    $('#dlg-confirma-texto').textContent = texto;
    $('#dlg-confirma-ok').textContent = botao;
    return new Promise((resolver) => {
      let confirmado = false;
      const ok = $('#dlg-confirma-ok');
      const aoConfirmar = () => {
        confirmado = true;
        dlg.close();
      };
      ok.addEventListener('click', aoConfirmar, { once: true });
      dlg.addEventListener(
        'close',
        () => {
          ok.removeEventListener('click', aoConfirmar);
          resolver(confirmado);
        },
        { once: true }
      );
      dlg.showModal();
    });
  }

  // ---------- Abas ----------
  function mostrarAba(nome) {
    document.querySelectorAll('.aba').forEach((b) => {
      if (b.dataset.aba === nome) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    $('#aba-agenda').hidden = nome !== 'agenda';
    $('#aba-servicos').hidden = nome !== 'servicos';
    if (nome === 'servicos') carregarServicos();
    else carregarAgenda();
  }
  document.querySelectorAll('.aba').forEach((b) =>
    b.addEventListener('click', () => mostrarAba(b.dataset.aba))
  );

  // ---------- Agenda ----------
  let dataAtual = null;

  const somarDias = (data, n) => {
    const d = new Date(`${data}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };

  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  async function carregarAgenda(data) {
    try {
      const rota = data ? `/api/admin/agenda?data=${data}` : '/api/admin/agenda';
      const agenda = await chamar(rota);
      dataAtual = agenda.data;
      $('#agenda-data').value = agenda.data;
      renderizarAgenda(agenda);
    } catch (e) {
      if (e.status !== 401) aviso(e.message);
    }
  }

  function renderizarAgenda(agenda) {
    $('#agenda-titulo').textContent = diaCompleto(agenda.data);

    const ativos = agenda.agendamentos.filter((a) => a.status !== 'cancelado');
    const cancelados = agenda.agendamentos.length - ativos.length;
    const partes = [];
    if (!agenda.aberto) partes.push('O estúdio fecha neste dia.');
    else {
      partes.push(ativos.length ? plural(ativos.length, 'atendimento', 'atendimentos') : 'Nenhum atendimento marcado');
      if (agenda.bloqueios.length) partes.push(plural(agenda.bloqueios.length, 'horário bloqueado', 'horários bloqueados'));
      if (cancelados) partes.push(plural(cancelados, 'cancelamento', 'cancelamentos'));
    }
    $('#agenda-resumo').textContent = partes.join(', ') + (agenda.aberto ? '.' : '');

    const itens = [
      ...agenda.agendamentos.map((a) => ({ tipo: 'agendamento', inicio: a.hora, dado: a })),
      ...agenda.bloqueios.map((b) => ({ tipo: 'bloqueio', inicio: b.inicio, dado: b }))
    ].sort((x, y) => x.inicio.localeCompare(y.inicio));

    const lista = $('#agenda-lista');
    if (!itens.length) {
      lista.replaceChildren(
        h('li', { class: 'vazio-agenda' }, agenda.aberto ? 'Nada marcado para este dia ainda.' : 'Sem atendimento neste dia.')
      );
      return;
    }
    lista.replaceChildren(...itens.map((i) => (i.tipo === 'bloqueio' ? itemBloqueio(i.dado) : itemAgendamento(i.dado))));
  }

  function itemAgendamento(a) {
    const rotulos = { concluido: 'Concluído', cancelado: 'Cancelado' };
    const zap = `https://wa.me/55${a.telefone}`;
    const acoes = [];
    if (a.status === 'agendado') {
      acoes.push(
        h('button', { type: 'button', class: 'botao botao-contorno', onclick: () => mudarStatus(a, 'concluido', 'Atendimento concluído.') }, 'Concluir'),
        h('button', { type: 'button', class: 'botao botao-perigo', onclick: () => cancelarAgendamento(a) }, 'Cancelar')
      );
    } else if (a.status === 'concluido') {
      acoes.push(h('button', { type: 'button', class: 'botao botao-contorno', onclick: () => mudarStatus(a, 'agendado', 'Atendimento reaberto.') }, 'Reabrir'));
    }

    return h(
      'li',
      { class: `item ${a.status === 'agendado' ? '' : a.status}` },
      h('div', { class: 'item-hora' }, a.hora, h('small', {}, `até ${a.hora_fim}`)),
      h(
        'div',
        {},
        h('p', { class: 'item-nome' }, a.cliente, rotulos[a.status] && h('span', { class: `etiqueta etiqueta-${a.status}` }, rotulos[a.status])),
        h(
          'p',
          { class: 'item-detalhe' },
          `${a.servico}, ${formatarPreco(a.preco_centavos)}. `,
          h('a', { href: zap, target: '_blank', rel: 'noopener' }, formatarTelefone(a.telefone)),
          ` Código ${a.codigo}.`
        )
      ),
      h('div', { class: 'item-acoes' }, ...acoes)
    );
  }

  function itemBloqueio(b) {
    return h(
      'li',
      { class: 'item bloqueio' },
      h('div', { class: 'item-hora' }, b.inicio, h('small', {}, `até ${b.fim}`)),
      h('div', {}, h('p', { class: 'item-nome' }, 'Horário bloqueado'), b.motivo && h('p', { class: 'item-detalhe' }, b.motivo)),
      h(
        'div',
        { class: 'item-acoes' },
        h('button', { type: 'button', class: 'botao botao-contorno', onclick: () => removerBloqueio(b) }, 'Liberar horário')
      )
    );
  }

  function formatarTelefone(d) {
    return d.length === 11
      ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
      : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  }

  async function mudarStatus(a, status, mensagem) {
    try {
      await chamar(`/api/admin/agendamentos/${a.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      aviso(mensagem);
      carregarAgenda(dataAtual);
    } catch (e) {
      if (e.status !== 401) aviso(e.message);
    }
  }

  async function cancelarAgendamento(a) {
    const sim = await confirmar({
      titulo: `Cancelar o horário de ${a.cliente}?`,
      texto: `${a.servico}, às ${a.hora}. O horário volta a ficar livre. Avise a cliente pelo WhatsApp.`,
      botao: 'Cancelar agendamento'
    });
    if (sim) mudarStatus(a, 'cancelado', 'Agendamento cancelado.');
  }

  async function removerBloqueio(b) {
    try {
      await chamar(`/api/admin/bloqueios/${b.id}`, { method: 'DELETE' });
      aviso('Horário liberado.');
      carregarAgenda(dataAtual);
    } catch (e) {
      if (e.status !== 401) aviso(e.message);
    }
  }

  $('#agenda-data').addEventListener('change', (e) => e.target.value && carregarAgenda(e.target.value));
  $('#dia-anterior').addEventListener('click', () => carregarAgenda(somarDias(dataAtual, -1)));
  $('#dia-seguinte').addEventListener('click', () => carregarAgenda(somarDias(dataAtual, 1)));
  $('#dia-hoje').addEventListener('click', () => carregarAgenda());

  $('#form-bloqueio').addEventListener('submit', async (e) => {
    e.preventDefault();
    const erro = $('#erro-bloqueio');
    erro.hidden = true;
    try {
      await chamar('/api/admin/bloqueios', {
        method: 'POST',
        body: JSON.stringify({
          data: dataAtual,
          inicio: $('#bloq-inicio').value,
          fim: $('#bloq-fim').value,
          motivo: $('#bloq-motivo').value
        })
      });
      $('#bloq-motivo').value = '';
      aviso('Horário bloqueado.');
      carregarAgenda(dataAtual);
    } catch (err) {
      if (err.status === 401) return;
      erro.textContent = err.message;
      erro.hidden = false;
    }
  });

  // ---------- Serviços ----------
  async function carregarServicos() {
    try {
      const servicos = await chamar('/api/admin/servicos');
      $('#lista-servicos-admin').replaceChildren(...servicos.map(itemServico));
    } catch (e) {
      if (e.status !== 401) aviso(e.message);
    }
  }

  function itemServico(s) {
    const ativo = s.ativo === 1;
    return h(
      'li',
      { class: `servico-item ${ativo ? '' : 'inativo'}` },
      h('img', { class: 'servico-foto', src: `img/${s.foto}.webp`, alt: '', width: '56', height: '56' }),
      h('h2', {}, s.nome, !ativo && h('span', { class: 'etiqueta etiqueta-cancelado' }, 'Oculto')),
      h('p', {}, `${formatarDuracao(s.duracao)}, ${formatarPreco(s.preco_centavos)}`),
      h(
        'div',
        { class: 'item-acoes' },
        h('button', { type: 'button', class: 'botao botao-contorno', onclick: () => abrirServico(s) }, 'Editar'),
        h(
          'button',
          { type: 'button', class: 'botao botao-contorno', onclick: () => alternarServico(s) },
          ativo ? 'Ocultar' : 'Mostrar'
        ),
        h('button', { type: 'button', class: 'botao botao-perigo', onclick: () => excluirServico(s) }, 'Excluir')
      )
    );
  }

  const paraCentavos = (texto) => {
    const numero = Number(String(texto).trim().replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(numero) ? Math.round(numero * 100) : NaN;
  };
  const paraReais = (centavos) => (centavos / 100).toFixed(2).replace('.', ',');

  function abrirServico(s) {
    $('#erro-servico').hidden = true;
    $('#dlg-servico-titulo').textContent = s ? 'Editar serviço' : 'Novo serviço';
    $('#servico-id').value = s ? s.id : '';
    $('#servico-nome').value = s ? s.nome : '';
    $('#servico-duracao').value = s ? s.duracao : 30;
    $('#servico-preco').value = s ? paraReais(s.preco_centavos) : '';
    $('#servico-foto').value = s ? s.foto : 'cabelo';
    $('#servico-ativo').checked = s ? s.ativo === 1 : true;
    $('#dlg-servico').showModal();
    $('#servico-nome').focus();
  }

  $('#btn-novo-servico').addEventListener('click', () => abrirServico(null));

  $('#form-servico').addEventListener('submit', async (e) => {
    e.preventDefault();
    const erro = $('#erro-servico');
    erro.hidden = true;
    const id = $('#servico-id').value;
    const preco = paraCentavos($('#servico-preco').value);
    if (Number.isNaN(preco) || preco < 0) {
      erro.textContent = 'Informe um preço válido, por exemplo 80,00.';
      erro.hidden = false;
      return;
    }
    try {
      await chamar(id ? `/api/admin/servicos/${id}` : '/api/admin/servicos', {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify({
          nome: $('#servico-nome').value,
          duracao: Number($('#servico-duracao').value),
          preco_centavos: preco,
          foto: $('#servico-foto').value,
          ativo: $('#servico-ativo').checked
        })
      });
      $('#dlg-servico').close();
      aviso(id ? 'Serviço atualizado.' : 'Serviço criado.');
      carregarServicos();
    } catch (err) {
      if (err.status === 401) return;
      erro.textContent = err.message;
      erro.hidden = false;
    }
  });

  async function alternarServico(s) {
    try {
      await chamar(`/api/admin/servicos/${s.id}`, {
        method: 'PUT',
        body: JSON.stringify({ nome: s.nome, duracao: s.duracao, preco_centavos: s.preco_centavos, foto: s.foto, ativo: s.ativo !== 1 })
      });
      aviso(s.ativo === 1 ? 'Serviço oculto para os clientes.' : 'Serviço visível para os clientes.');
      carregarServicos();
    } catch (e) {
      if (e.status !== 401) aviso(e.message);
    }
  }

  async function excluirServico(s) {
    const sim = await confirmar({
      titulo: `Excluir ${s.nome}?`,
      texto: 'Só dá para excluir serviços sem histórico de agendamentos. Nos demais casos, use Ocultar.',
      botao: 'Excluir serviço'
    });
    if (!sim) return;
    try {
      await chamar(`/api/admin/servicos/${s.id}`, { method: 'DELETE' });
      aviso('Serviço excluído.');
      carregarServicos();
    } catch (e) {
      if (e.status !== 401) aviso(e.message);
    }
  }

  // ---------- Início ----------
  function entrar() {
    mostrarTela(true);
    mostrarAba('agenda');
  }

  if (token) {
    // Confere se o token guardado ainda vale antes de mostrar o painel
    mostrarTela(true);
    carregarAgenda();
  } else {
    mostrarTela(false);
  }
})();
