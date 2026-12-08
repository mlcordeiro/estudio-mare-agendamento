// Funções comuns às páginas do cliente e do dono.
// Todo conteúdo vindo do servidor ou do usuário entra na página com textContent
// (função h), nunca como HTML, para evitar XSS.
(function () {
  'use strict';

  const $ = (seletor, raiz = document) => raiz.querySelector(seletor);

  function h(tag, atributos = {}, ...filhos) {
    const el = document.createElement(tag);
    for (const [chave, valor] of Object.entries(atributos)) {
      if (valor === false || valor == null) continue;
      if (chave === 'class') el.className = valor;
      else if (chave.startsWith('on')) el.addEventListener(chave.slice(2), valor);
      else el.setAttribute(chave, valor === true ? '' : valor);
    }
    for (const filho of filhos.flat()) {
      if (filho == null || filho === false) continue;
      el.append(filho.nodeType ? filho : document.createTextNode(String(filho)));
    }
    return el;
  }

  const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const formatarPreco = (centavos) => moeda.format(centavos / 100).replace(/ /g, ' ');

  function formatarDuracao(min) {
    const horas = Math.floor(min / 60);
    const resto = min % 60;
    if (!horas) return `${resto} min`;
    return resto ? `${horas} h ${resto} min` : `${horas} h`;
  }

  // Datas "AAAA-MM-DD" são tratadas ao meio-dia UTC para o fuso do navegador nunca mudar o dia
  const dataUTC = (data) => new Date(`${data}T12:00:00Z`);
  const formatarData = (data, opcoes) =>
    new Intl.DateTimeFormat('pt-BR', { ...opcoes, timeZone: 'UTC' }).format(dataUTC(data));
  const diaCompleto = (data) => formatarData(data, { weekday: 'long', day: 'numeric', month: 'long' });
  const diaCurto = (data) => formatarData(data, { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');

  let timerAviso = null;
  function aviso(mensagem) {
    const el = $('#aviso');
    el.textContent = mensagem;
    el.classList.add('visivel');
    clearTimeout(timerAviso);
    timerAviso = setTimeout(() => el.classList.remove('visivel'), 3000);
  }

  async function api(rota, { token, ...opcoes } = {}) {
    let resposta;
    try {
      resposta = await fetch(rota, {
        ...opcoes,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      });
    } catch {
      throw new Error('Sem conexão com o servidor. Verifique sua internet e tente de novo.');
    }
    const corpo = resposta.status === 204 ? null : await resposta.json().catch(() => null);
    if (!resposta.ok) {
      const erro = new Error((corpo && corpo.erro) || 'Algo deu errado. Tente de novo.');
      erro.status = resposta.status;
      throw erro;
    }
    return corpo;
  }

  window.U = { $, h, formatarPreco, formatarDuracao, formatarData, diaCompleto, diaCurto, aviso, api };
})();
