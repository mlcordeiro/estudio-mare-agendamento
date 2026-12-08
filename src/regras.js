// Regras de horário do salão. Tudo aqui é função pura (sem banco, sem relógio global),
// por isso dá para testar facilmente.
//
// Convenções:
//  - datas são strings "AAAA-MM-DD"
//  - horários são minutos desde a meia-noite (09:00 = 540)

const CONFIG = {
  abre: 9 * 60, // 09:00
  fecha: 18 * 60, // 18:00
  passo: 30, // os horários começam de 30 em 30 minutos
  diasAbertos: [1, 2, 3, 4, 5, 6], // segunda a sábado (0 = domingo)
  diasNaFrente: 30, // quantos dias o cliente pode agendar
  antecedenciaMin: 30, // minutos mínimos entre agora e o início do atendimento
  fuso: 'America/Recife'
};

const REGEX_DATA = /^\d{4}-\d{2}-\d{2}$/;

function paraMinutos(hhmm) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm));
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return NaN;
  return h * 60 + min;
}

function paraHHMM(minutos) {
  const h = String(Math.floor(minutos / 60)).padStart(2, '0');
  const m = String(minutos % 60).padStart(2, '0');
  return `${h}:${m}`;
}

// "2026-02-30" tem formato certo mas não existe; isso confere de verdade
function dataValida(data) {
  if (!REGEX_DATA.test(String(data))) return false;
  const d = new Date(`${data}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === data;
}

function diaDaSemana(data) {
  return new Date(`${data}T12:00:00Z`).getUTCDay();
}

function somarDias(data, n) {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Data e hora de agora no fuso do salão, independente do fuso do servidor
function agoraNoFuso(instante = new Date(), fuso = CONFIG.fuso) {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: fuso,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    })
      .formatToParts(instante)
      .map((p) => [p.type, p.value])
  );
  return {
    data: `${partes.year}-${partes.month}-${partes.day}`,
    minutos: Number(partes.hour) * 60 + Number(partes.minute)
  };
}

// Dois intervalos [ini, fim) se sobrepõem quando um começa antes de o outro terminar
function conflita(ini, fim, intervalos) {
  return intervalos.some((o) => ini < o.fim && o.inicio < fim);
}

function diaAberto(data, config = CONFIG) {
  return config.diasAbertos.includes(diaDaSemana(data));
}

// A data está dentro da janela em que o cliente pode agendar?
function dataNaJanela(data, agora, config = CONFIG) {
  return data >= agora.data && data <= somarDias(agora.data, config.diasNaFrente);
}

// Horários de início possíveis para um serviço de `duracao` minutos.
// `ocupados` são os intervalos já tomados no dia (agendamentos e bloqueios).
function horariosLivres({ data, duracao, ocupados = [], agora, config = CONFIG }) {
  if (!dataValida(data) || !diaAberto(data, config) || !dataNaJanela(data, agora, config)) return [];

  const livres = [];
  for (let inicio = config.abre; inicio + duracao <= config.fecha; inicio += config.passo) {
    const fim = inicio + duracao;
    const jaPassou = data === agora.data && inicio < agora.minutos + config.antecedenciaMin;
    if (jaPassou) continue;
    if (conflita(inicio, fim, ocupados)) continue;
    livres.push(paraHHMM(inicio));
  }
  return livres;
}

function limparTelefone(texto) {
  return String(texto || '').replace(/\D/g, '');
}

// Telefone brasileiro: DDD + 8 ou 9 dígitos (aceita o prefixo 55)
function telefoneValido(texto) {
  let digitos = limparTelefone(texto);
  if (digitos.startsWith('55') && digitos.length > 11) digitos = digitos.slice(2);
  return digitos.length === 10 || digitos.length === 11;
}

// Código sem letras e números que se confundem (0/O, 1/I/L)
const ALFABETO_CODIGO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function gerarCodigo(aleatorio = Math.random) {
  let codigo = '';
  for (let i = 0; i < 8; i++) {
    codigo += ALFABETO_CODIGO[Math.floor(aleatorio() * ALFABETO_CODIGO.length)];
  }
  return codigo;
}

module.exports = {
  CONFIG,
  paraMinutos,
  paraHHMM,
  dataValida,
  diaDaSemana,
  somarDias,
  agoraNoFuso,
  conflita,
  diaAberto,
  dataNaJanela,
  horariosLivres,
  limparTelefone,
  telefoneValido,
  gerarCodigo
};
