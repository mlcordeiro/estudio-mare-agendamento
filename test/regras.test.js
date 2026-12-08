const test = require('node:test');
const assert = require('node:assert/strict');
const r = require('../src/regras');

// 2026-12-07 é uma segunda-feira; 2026-12-13 é um domingo
const SEGUNDA = '2026-12-07';
const DOMINGO = '2026-12-13';
const agoraDeManha = { data: '2026-12-01', minutos: 8 * 60 }; // bem antes de tudo

test('converte entre minutos e HH:MM', () => {
  assert.equal(r.paraMinutos('09:30'), 570);
  assert.equal(r.paraHHMM(570), '09:30');
  assert.ok(Number.isNaN(r.paraMinutos('25:00')));
  assert.ok(Number.isNaN(r.paraMinutos('9:30')));
});

test('valida datas de verdade, inclusive as que não existem', () => {
  assert.ok(r.dataValida('2026-12-07'));
  assert.ok(!r.dataValida('2026-02-30'));
  assert.ok(!r.dataValida('07/12/2026'));
  assert.ok(!r.dataValida(''));
});

test('somarDias atravessa fim de mês e de ano', () => {
  assert.equal(r.somarDias('2026-12-31', 1), '2027-01-01');
  assert.equal(r.somarDias('2026-03-01', -1), '2026-02-28');
});

test('agoraNoFuso usa o fuso do salão e não o do servidor', () => {
  // 02:30 UTC de 8/12 ainda é 23:30 de 7/12 em Recife (UTC-3)
  const a = r.agoraNoFuso(new Date('2026-12-08T02:30:00Z'), 'America/Recife');
  assert.deepEqual(a, { data: '2026-12-07', minutos: 23 * 60 + 30 });
});

test('conflita: intervalos que apenas se encostam não conflitam', () => {
  const ocupados = [{ inicio: 600, fim: 660 }]; // 10:00-11:00
  assert.equal(r.conflita(540, 600, ocupados), false); // termina quando o outro começa
  assert.equal(r.conflita(660, 720, ocupados), false); // começa quando o outro termina
  assert.equal(r.conflita(630, 690, ocupados), true);
  assert.equal(r.conflita(570, 630, ocupados), true);
  assert.equal(r.conflita(540, 720, ocupados), true); // engloba o outro
});

test('dia vazio: todos os horários de 30 em 30, respeitando o fechamento', () => {
  const h = r.horariosLivres({ data: SEGUNDA, duracao: 30, agora: agoraDeManha });
  assert.equal(h[0], '09:00');
  assert.equal(h.at(-1), '17:30'); // 17:30 + 30 = 18:00, cabe
  assert.equal(h.length, 18);
});

test('serviço longo não pode começar tão tarde que passe do fechamento', () => {
  const h = r.horariosLivres({ data: SEGUNDA, duracao: 120, agora: agoraDeManha });
  assert.equal(h.at(-1), '16:00'); // 16:00 + 2h = 18:00
  assert.ok(!h.includes('16:30'));
});

test('horário ocupado bloqueia também os horários que invadiriam o atendimento', () => {
  // já existe um atendimento das 10:00 às 11:00
  const ocupados = [{ inicio: 600, fim: 660 }];
  const h = r.horariosLivres({ data: SEGUNDA, duracao: 60, ocupados, agora: agoraDeManha });
  assert.ok(h.includes('09:00')); // termina às 10:00, encosta mas não invade
  assert.ok(!h.includes('09:30')); // terminaria às 10:30
  assert.ok(!h.includes('10:00'));
  assert.ok(!h.includes('10:30'));
  assert.ok(h.includes('11:00'));
});

test('domingo está fechado', () => {
  assert.deepEqual(r.horariosLivres({ data: DOMINGO, duracao: 30, agora: agoraDeManha }), []);
});

test('hoje: não oferece horários que já passaram nem os da antecedência mínima', () => {
  const agora = { data: SEGUNDA, minutos: 10 * 60 + 10 }; // 10:10
  const h = r.horariosLivres({ data: SEGUNDA, duracao: 30, agora });
  // 10:10 + 30 min de antecedência = 10:40, então o primeiro é 11:00
  assert.equal(h[0], '11:00');
});

test('não oferece datas no passado nem além da janela', () => {
  const agora = { data: SEGUNDA, minutos: 8 * 60 };
  assert.deepEqual(r.horariosLivres({ data: '2026-12-05', duracao: 30, agora }), []);
  assert.deepEqual(r.horariosLivres({ data: '2027-03-01', duracao: 30, agora }), []);
});

test('depois do expediente, hoje não sobra nada', () => {
  const agora = { data: SEGUNDA, minutos: 17 * 60 + 45 };
  assert.deepEqual(r.horariosLivres({ data: SEGUNDA, duracao: 30, agora }), []);
});

test('telefone: aceita formatos comuns e rejeita lixo', () => {
  assert.ok(r.telefoneValido('(81) 99999-1234'));
  assert.ok(r.telefoneValido('81 3333-1234'));
  assert.ok(r.telefoneValido('+55 81 99999-1234'));
  assert.ok(!r.telefoneValido('12345'));
  assert.ok(!r.telefoneValido('abc'));
});

test('código tem 8 caracteres sem letras ambíguas', () => {
  for (let i = 0; i < 200; i++) {
    const c = r.gerarCodigo();
    assert.match(c, /^[A-HJKMNP-Z2-9]{8}$/);
  }
});
