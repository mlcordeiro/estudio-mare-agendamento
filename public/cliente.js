// Tela do cliente: agendamento em 3 passos.
// Todo conteúdo vindo do servidor ou do usuário entra na página com textContent
// (função h), nunca como HTML, para evitar XSS.
(function () {
  'use strict';

  const { $, h, formatarPreco, formatarDuracao, formatarData, diaCompleto, diaCurto, aviso, api } = window.U;

  // ---------- Estado ----------
  const estado = {
    config: null,
    servicos: [],
    servico: null,
    dias: [],
    data: null,
    hora: null,
    agendamento: null, // o que acabou de ser criado
    paraCancelar: null, // agendamento que o cliente está prestes a cancelar
    pedidoDias: 0,
    pedidoHorarios: 0
  };

  // ---------- Foto do painel ----------
  // A foto muda conforme o serviço: ao passar o mouse ou focar (prévia) e ao escolher
  const FOTO_PADRAO = 'cabelo';
  function mostrarFoto(foto) {
    document.querySelectorAll('.painel-fotos img').forEach((img) => {
      img.classList.toggle('ativa', img.dataset.foto === foto);
    });
  }
  const fotoEscolhida = () => (estado.servico && estado.servico.foto) || FOTO_PADRAO;

  // ---------- Ticket ----------
  function atualizarTicket() {
    const { servico, data, hora } = estado;
    const preencher = (id, texto, placeholder) => {
      const el = $(id);
      const novo = texto || placeholder;
      const mudou = el.textContent !== novo;
      el.textContent = novo;
      el.classList.toggle('vazio', !texto);
      if (mudou && texto) animar(el);
    };
    preencher('#t-servico', servico && servico.nome, 'Escolha um serviço');
    preencher('#t-quando', data && hora && `${diaCurto(data)}, ${hora}`, data ? 'Escolha um horário' : 'Escolha dia e horário');
    preencher('#t-duracao', servico && formatarDuracao(servico.duracao), '—');
    const total = servico ? formatarPreco(servico.preco_centavos) : '—';
    if ($('#t-total').textContent !== total) {
      $('#t-total').textContent = total;
      if (servico) animar($('#t-total'));
    }
  }

  // Reinicia a animação "mudou" do elemento (o valor acabou de mudar)
  function animar(el) {
    el.classList.remove('mudou');
    void el.offsetWidth;
    el.classList.add('mudou');
  }

  // ---------- Passos ----------
  const PASSOS = ['passo-1', 'passo-2', 'passo-3', 'passo-ok'];

  function mostrarPasso(id, { focar = true } = {}) {
    // O sentido decide de que lado o passo novo entra (avançar ou voltar)
    const atual = PASSOS.findIndex((p) => !$('#' + p).hidden);
    document.body.dataset.sentido = PASSOS.indexOf(id) < atual ? 'volta' : 'ida';
    PASSOS.forEach((p) => {
      $('#' + p).hidden = p !== id;
    });
    const indice = PASSOS.indexOf(id);
    document.querySelectorAll('#progresso span').forEach((barra, i) => {
      barra.classList.toggle('feito', i <= indice);
    });
    $('#progresso').hidden = id === 'passo-ok';
    if (focar) {
      const titulo = $('h2', $('#' + id));
      titulo.focus({ preventScroll: true });
      if (window.matchMedia('(max-width: 960px)').matches) {
        $('#passos').scrollIntoView({ block: 'start' });
      } else {
        window.scrollTo({ top: $('#agendar').offsetTop });
      }
    }
  }

  document.querySelectorAll('[data-voltar]').forEach((b) =>
    b.addEventListener('click', () => {
      const atual = PASSOS.findIndex((p) => !$('#' + p).hidden);
      mostrarPasso(PASSOS[Math.max(0, atual - 1)]);
    })
  );

  // ----- Passo 1: serviços -----
  function renderizarServicos() {
    const lista = $('#lista-servicos');
    lista.replaceChildren(
      ...estado.servicos.map((s) =>
        h(
          'li',
          {},
          h(
            'button',
            {
              type: 'button',
              class: 'servico',
              'aria-pressed': String(estado.servico && estado.servico.id === s.id),
              onclick: () => escolherServico(s),
              onmouseenter: () => mostrarFoto(s.foto),
              onfocus: () => mostrarFoto(s.foto),
              onmouseleave: () => mostrarFoto(fotoEscolhida()),
              onblur: () => mostrarFoto(fotoEscolhida())
            },
            h('span', { class: 'servico-nome' }, s.nome),
            h('span', { class: 'servico-duracao' }, formatarDuracao(s.duracao)),
            h('span', { class: 'servico-preco' }, formatarPreco(s.preco_centavos))
          )
        )
      )
    );
  }

  function escolherServico(servico) {
    const mudou = !estado.servico || estado.servico.id !== servico.id;
    estado.servico = servico;
    if (mudou) {
      estado.data = null;
      estado.hora = null;
    }
    atualizarTicket();
    renderizarServicos();
    mostrarFoto(servico.foto);
    mostrarPasso('passo-2');
    if (mudou || !estado.dias.length) carregarDias();
  }

  // ----- Passo 2: dia e horário -----
  async function carregarDias() {
    const pedido = ++estado.pedidoDias;
    $('#lista-dias').replaceChildren(h('p', { class: 'carregando' }, 'Carregando dias…'));
    $('#area-horarios').replaceChildren();
    try {
      const dias = await api(`/api/dias?servico=${estado.servico.id}`);
      if (pedido !== estado.pedidoDias) return; // chegou resposta velha
      estado.dias = dias;
      renderizarDias();
      const primeiro = dias.find((d) => d.aberto && d.livres > 0);
      if (primeiro) escolherDia(primeiro.data);
      else {
        $('#area-horarios').replaceChildren(
          h('p', { class: 'erro' }, 'Não há horários livres nos próximos dias. Fale com a gente pelo WhatsApp.')
        );
      }
    } catch (e) {
      if (pedido !== estado.pedidoDias) return;
      $('#lista-dias').replaceChildren(h('p', { class: 'erro', role: 'alert' }, e.message));
    }
  }

  function renderizarDias() {
    $('#lista-dias').replaceChildren(
      ...estado.dias.map((d) => {
        const indisponivel = !d.aberto || d.livres === 0;
        const [semana, dia, mes] = [
          formatarData(d.data, { weekday: 'short' }).replace(/\./g, ''),
          formatarData(d.data, { day: 'numeric' }),
          formatarData(d.data, { month: 'short' }).replace(/\./g, '')
        ];
        return h(
          'button',
          {
            type: 'button',
            class: 'dia',
            'data-data': d.data,
            disabled: indisponivel,
            'aria-pressed': String(d.data === estado.data),
            'aria-label': `${diaCompleto(d.data)}${indisponivel ? (d.aberto ? ', sem horários livres' : ', fechado') : ''}`,
            onclick: () => escolherDia(d.data)
          },
          h('span', { class: 'dia-semana' }, semana),
          h('span', { class: 'dia-numero' }, dia),
          h('span', { class: 'dia-mes' }, mes),
          indisponivel && h('span', { class: 'dia-estado' }, d.aberto ? 'lotado' : 'fechado')
        );
      })
    );
  }

  async function escolherDia(data) {
    estado.data = data;
    estado.hora = null;
    atualizarTicket();
    document.querySelectorAll('.dia').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.data === data));
    });
    const selecionado = $(`.dia[data-data="${data}"]`);
    if (selecionado) selecionado.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    const pedido = ++estado.pedidoHorarios;
    $('#area-horarios').replaceChildren(h('p', { class: 'carregando' }, 'Carregando horários…'));
    try {
      const { horarios } = await api(`/api/horarios?servico=${estado.servico.id}&data=${data}`);
      if (pedido !== estado.pedidoHorarios) return;
      renderizarHorarios(horarios);
    } catch (e) {
      if (pedido !== estado.pedidoHorarios) return;
      $('#area-horarios').replaceChildren(h('p', { class: 'erro', role: 'alert' }, e.message));
    }
  }

  function renderizarHorarios(horarios) {
    const area = $('#area-horarios');
    if (!horarios.length) {
      area.replaceChildren(h('p', { class: 'dica' }, 'Sem horários nesse dia. Escolha outro dia.'));
      return;
    }
    const grupo = (titulo, lista) =>
      lista.length
        ? [
            h('h2', { class: 'periodo' }, titulo),
            h(
              'div',
              { class: 'horarios' },
              ...lista.map((hora) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'horario',
                    'aria-pressed': String(hora === estado.hora),
                    onclick: () => escolherHorario(hora)
                  },
                  hora
                )
              )
            )
          ]
        : [];
    area.replaceChildren(
      ...grupo('Manhã', horarios.filter((x) => x < '12:00')),
      ...grupo('Tarde', horarios.filter((x) => x >= '12:00'))
    );
  }

  function escolherHorario(hora) {
    estado.hora = hora;
    atualizarTicket();
    mostrarPasso('passo-3');
    $('#nome').focus();
  }

  // ----- Passo 3: dados -----
  const formatarTelefone = (texto) => {
    const d = texto.replace(/\D/g, '').slice(0, 11);
    if (d.length <= 2) return d;
    if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  };
  $('#telefone').addEventListener('blur', (e) => {
    e.target.value = formatarTelefone(e.target.value);
  });

  function mostrarErroDados(mensagem) {
    const el = $('#erro-dados');
    el.textContent = mensagem;
    el.hidden = !mensagem;
  }

  $('#form-dados').addEventListener('submit', async (e) => {
    e.preventDefault();
    mostrarErroDados('');
    const nome = $('#nome').value.trim();
    const telefone = $('#telefone').value;
    if (nome.length < 2) return mostrarErroDados('Informe seu nome.');
    if (telefone.replace(/\D/g, '').length < 10) {
      return mostrarErroDados('Informe um telefone com DDD, por exemplo (81) 99999-1234.');
    }

    const botao = $('#btn-confirmar');
    botao.disabled = true;
    botao.textContent = 'Confirmando…';
    try {
      estado.agendamento = await api('/api/agendamentos', {
        method: 'POST',
        body: JSON.stringify({
          servico_id: estado.servico.id,
          data: estado.data,
          hora: estado.hora,
          nome,
          telefone
        })
      });
      mostrarConfirmacao();
    } catch (erro) {
      if (erro.status === 409) {
        // Alguém reservou esse horário enquanto o cliente preenchia os dados
        aviso(erro.message);
        mostrarPasso('passo-2');
        carregarDias();
      } else {
        mostrarErroDados(erro.message);
      }
    } finally {
      botao.disabled = false;
      botao.textContent = 'Confirmar agendamento';
    }
  });

  // ----- Confirmação -----
  function linkWhatsApp(a) {
    const texto =
      `Olá! Sou ${a.cliente} e agendei ${a.servico} no ${estado.config.nome} ` +
      `para ${diaCompleto(a.data)}, às ${a.hora}. Código: ${a.codigo}`;
    return `https://wa.me/${estado.config.whatsapp}?text=${encodeURIComponent(texto)}`;
  }

  function mostrarConfirmacao() {
    const a = estado.agendamento;
    $('#h-ok').textContent = `Tudo certo, ${a.cliente.split(' ')[0]}!`;
    $('#ok-texto').textContent =
      `${a.servico} na ${diaCompleto(a.data)}, às ${a.hora}. Chegue alguns minutos antes.`;
    $('#ok-codigo').textContent = a.codigo;
    $('#ok-whats').href = linkWhatsApp(a);
    mostrarPasso('passo-ok');
  }

  const escapeICS = (t) => String(t).replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');

  function baixarCalendario(a) {
    const compacto = (data, hhmm) => `${data.replace(/-/g, '')}T${hhmm.replace(':', '')}00`;
    const carimbo = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const linhas = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Estudio Mare//Agendamento//PT',
      'BEGIN:VEVENT',
      `UID:${a.codigo}@estudio-mare`,
      `DTSTAMP:${carimbo}`,
      `DTSTART;TZID=America/Recife:${compacto(a.data, a.hora)}`,
      `DTEND;TZID=America/Recife:${compacto(a.data, a.hora_fim)}`,
      `SUMMARY:${escapeICS(`${a.servico} - ${estado.config.nome}`)}`,
      `DESCRIPTION:${escapeICS(`Código do agendamento: ${a.codigo}`)}`,
      'LOCATION:Boa Viagem\\, Recife',
      'END:VEVENT',
      'END:VCALENDAR'
    ];
    const blob = new Blob([linhas.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = h('a', { href: url, download: `agendamento-${a.codigo}.ics` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  $('#ok-calendario').addEventListener('click', () => baixarCalendario(estado.agendamento));

  function reiniciar() {
    estado.servico = null;
    estado.data = null;
    estado.hora = null;
    estado.dias = [];
    estado.agendamento = null;
    $('#form-dados').reset();
    mostrarErroDados('');
    atualizarTicket();
    renderizarServicos();
    mostrarFoto(FOTO_PADRAO);
    mostrarPasso('passo-1');
  }
  $('#ok-novo').addEventListener('click', reiniciar);

  // ----- Cancelamento (serve para a tela de confirmação e para a consulta) -----
  function pedirCancelamento(agendamento, origem) {
    estado.paraCancelar = { agendamento, origem };
    $('#cancelar-texto').textContent =
      `${agendamento.servico}, ${diaCompleto(agendamento.data)}, às ${agendamento.hora}. ` +
      'O horário volta a ficar livre para outras pessoas.';
    $('#dlg-cancelar').showModal();
  }

  $('#ok-cancelar').addEventListener('click', () => pedirCancelamento(estado.agendamento, 'confirmacao'));

  $('#btn-confirmar-cancelar').addEventListener('click', async () => {
    const { agendamento, origem } = estado.paraCancelar;
    try {
      await api(`/api/agendamentos/${agendamento.codigo}/cancelar`, { method: 'POST' });
      $('#dlg-cancelar').close();
      aviso('Agendamento cancelado.');
      if (origem === 'confirmacao') reiniciar();
      else buscarCodigo(agendamento.codigo);
    } catch (e) {
      $('#dlg-cancelar').close();
      aviso(e.message);
    }
  });

  // ----- Consulta por código -----
  const ROTULO_STATUS = { agendado: 'Agendado', concluido: 'Concluído', cancelado: 'Cancelado' };

  async function buscarCodigo(codigo) {
    const erro = $('#consulta-erro');
    const resultado = $('#consulta-resultado');
    erro.hidden = true;
    resultado.hidden = true;
    try {
      const a = await api(`/api/agendamentos/${encodeURIComponent(codigo)}`);
      resultado.replaceChildren(
        h(
          'dl',
          {},
          h('div', {}, h('dt', {}, 'Serviço'), h('dd', {}, a.servico)),
          h('div', {}, h('dt', {}, 'Quando'), h('dd', {}, `${diaCompleto(a.data)}, às ${a.hora}`)),
          h('div', {}, h('dt', {}, 'Situação'), h('dd', {}, h('span', { class: `etiqueta etiqueta-${a.status}` }, ROTULO_STATUS[a.status]))),
          a.status === 'agendado' &&
            h(
              'div',
              {},
              h('button', { type: 'button', class: 'botao botao-perigo', onclick: () => pedirCancelamento(a, 'consulta') }, 'Cancelar agendamento')
            )
        )
      );
      resultado.hidden = false;
    } catch (e) {
      erro.textContent = e.message;
      erro.hidden = false;
    }
  }

  document.querySelectorAll('[data-abrir-consulta]').forEach((botao) =>
    botao.addEventListener('click', () => {
      $('#consulta-erro').hidden = true;
      $('#consulta-resultado').hidden = true;
      $('#dlg-consulta').showModal();
      $('#codigo-busca').focus();
    })
  );

  // "Agendar serviço" na capa: rola até os passos e leva o foco para o título do passo atual
  $('#ir-agendar').addEventListener('click', (e) => {
    e.preventDefault();
    $('#agendar').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const atual = PASSOS.find((p) => !$('#' + p).hidden);
    $('h2', $('#' + atual)).focus({ preventScroll: true });
  });

  $('#form-consulta').addEventListener('submit', (e) => {
    e.preventDefault();
    const codigo = $('#codigo-busca').value.trim();
    if (!codigo) {
      $('#consulta-erro').textContent = 'Digite o código do agendamento.';
      $('#consulta-erro').hidden = false;
      return;
    }
    buscarCodigo(codigo);
  });

  // Botões "Fechar" e clique fora dos diálogos
  document.querySelectorAll('[data-fechar]').forEach((b) =>
    b.addEventListener('click', () => b.closest('dialog').close())
  );
  document.querySelectorAll('dialog').forEach((d) =>
    d.addEventListener('click', (e) => {
      if (e.target === d) d.close();
    })
  );

  // ---------- Início ----------
  async function iniciar() {
    try {
      const [config, servicos] = await Promise.all([api('/api/config'), api('/api/servicos')]);
      estado.config = config;
      estado.servicos = servicos;
      $('#salao-nome').textContent = config.nome;
      document.title = `Agende seu horário | ${config.nome}`;
      renderizarServicos();
      mostrarPasso('passo-1', { focar: false });
    } catch (e) {
      $('#lista-servicos').replaceChildren(
        h('li', { class: 'erro', role: 'alert' }, 'Não foi possível carregar os serviços. Recarregue a página.')
      );
    }
  }

  atualizarTicket();
  iniciar();
})();
