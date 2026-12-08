const test = require('node:test');
const assert = require('node:assert/strict');
const { abrirBanco } = require('../src/banco');
const { criarApp } = require('../src/app');

// "Agora" fixo: segunda-feira, 7/12/2026, 09:00 em Recife (12:00 UTC)
const AGORA = new Date('2026-12-07T12:00:00Z');
const SEGUNDA = '2026-12-07';
const TERCA = '2026-12-08';
const DOMINGO = '2026-12-13';

async function iniciar(t) {
  const banco = abrirBanco(':memory:');
  const app = criarApp({ banco, relogio: () => AGORA, senhaAdmin: 'segredo' });
  const servidor = await new Promise((ok) => {
    const s = app.listen(0, () => ok(s));
  });
  const base = `http://127.0.0.1:${servidor.address().port}`;

  async function chamar(metodo, rota, corpo, token) {
    const resposta = await fetch(base + rota, {
      method: metodo,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: corpo ? JSON.stringify(corpo) : undefined
    });
    const texto = await resposta.text();
    return { status: resposta.status, json: texto ? JSON.parse(texto) : null };
  }

  // Fecha o servidor ao fim de cada teste, inclusive se o teste falhar
  t.after(() => {
    servidor.closeAllConnections();
    servidor.close();
  });

  return { chamar, base, banco };
}

const cliente = (extra = {}) => ({
  servico_id: 2, // Corte masculino, 30 min
  data: TERCA,
  hora: '10:00',
  nome: 'Maria Silva',
  telefone: '(81) 99999-1234',
  ...extra
});

async function logar(chamar) {
  const r = await chamar('POST', '/api/admin/login', { senha: 'segredo' });
  return r.json.token;
}

test('lista os serviços ativos', async (t) => {
  const { chamar } = await iniciar(t);
  const r = await chamar('GET', '/api/servicos');
  assert.equal(r.status, 200);
  assert.equal(r.json.length, 8);
  assert.deepEqual(Object.keys(r.json[0]).sort(), ['duracao', 'foto', 'id', 'nome', 'preco_centavos']);
  assert.equal(r.json.find((s) => s.nome === 'Manicure').foto, 'unhas');
});

test('horários de hoje respeitam a antecedência mínima', async (t) => {
  const { chamar } = await iniciar(t);
  const r = await chamar('GET', `/api/horarios?servico=2&data=${SEGUNDA}`);
  assert.equal(r.json.horarios[0], '09:30'); // agora são 09:00 e exige 30 min de antecedência
});

test('agenda, e o mesmo horário não pode ser agendado duas vezes', async (t) => {
  const { chamar } = await iniciar(t);
  const primeiro = await chamar('POST', '/api/agendamentos', cliente());
  assert.equal(primeiro.status, 201);
  assert.match(primeiro.json.codigo, /^[A-Z0-9]{8}$/);
  assert.equal(primeiro.json.hora, '10:00');
  assert.equal(primeiro.json.hora_fim, '10:30');

  const segundo = await chamar('POST', '/api/agendamentos', cliente({ nome: 'Outra Pessoa', telefone: '81988887777' }));
  assert.equal(segundo.status, 409);

  const lista = await chamar('GET', `/api/horarios?servico=2&data=${TERCA}`);
  assert.ok(!lista.json.horarios.includes('10:00'));
  assert.ok(lista.json.horarios.includes('10:30'));
});

test('um serviço longo não invade um horário já marcado', async (t) => {
  const { chamar } = await iniciar(t);
  await chamar('POST', '/api/agendamentos', cliente({ hora: '10:00' })); // 10:00-10:30
  // Coloração (120 min) às 09:00 terminaria às 11:00 e invadiria
  const r = await chamar('POST', '/api/agendamentos', cliente({ servico_id: 6, hora: '09:00', telefone: '81988887777' }));
  assert.equal(r.status, 409);
});

test('não agenda em domingo, no passado ou fora do horário', async (t) => {
  const { chamar } = await iniciar(t);
  assert.equal((await chamar('POST', '/api/agendamentos', cliente({ data: DOMINGO }))).status, 409);
  assert.equal((await chamar('POST', '/api/agendamentos', cliente({ data: '2026-12-01' }))).status, 409);
  assert.equal((await chamar('POST', '/api/agendamentos', cliente({ hora: '07:00' }))).status, 409);
  assert.equal((await chamar('POST', '/api/agendamentos', cliente({ hora: '17:45' }))).status, 409);
});

test('valida nome, telefone, data e serviço', async (t) => {
  const { chamar } = await iniciar(t);
  assert.equal((await chamar('POST', '/api/agendamentos', cliente({ nome: 'A' }))).status, 400);
  assert.equal((await chamar('POST', '/api/agendamentos', cliente({ telefone: '123' }))).status, 400);
  assert.equal((await chamar('POST', '/api/agendamentos', cliente({ data: '2026-02-30' }))).status, 400);
  assert.equal((await chamar('POST', '/api/agendamentos', cliente({ hora: 'abc' }))).status, 400);
  assert.equal((await chamar('POST', '/api/agendamentos', cliente({ servico_id: 999 }))).status, 404);
});

test('limita 3 agendamentos ativos por telefone', async (t) => {
  const { chamar } = await iniciar(t);
  for (const hora of ['09:00', '10:00', '11:00']) {
    assert.equal((await chamar('POST', '/api/agendamentos', cliente({ hora }))).status, 201);
  }
  const quarto = await chamar('POST', '/api/agendamentos', cliente({ hora: '14:00' }));
  assert.equal(quarto.status, 400);
  assert.match(quarto.json.erro, /3 agendamentos ativos/);
});

test('cancelar libera o horário e não dá para cancelar duas vezes', async (t) => {
  const { chamar } = await iniciar(t);
  const criado = await chamar('POST', '/api/agendamentos', cliente());
  const cod = criado.json.codigo;

  const consulta = await chamar('GET', `/api/agendamentos/${cod.toLowerCase()}`); // aceita minúsculas
  assert.equal(consulta.status, 200);
  assert.equal(consulta.json.cliente, 'Maria'); // só o primeiro nome
  assert.equal(consulta.json.telefone, undefined); // telefone não é exposto pelo código

  assert.equal((await chamar('POST', `/api/agendamentos/${cod}/cancelar`)).json.status, 'cancelado');
  assert.equal((await chamar('POST', `/api/agendamentos/${cod}/cancelar`)).status, 409);

  const lista = await chamar('GET', `/api/horarios?servico=2&data=${TERCA}`);
  assert.ok(lista.json.horarios.includes('10:00'));
  assert.equal((await chamar('GET', '/api/agendamentos/NAOEXISTE')).status, 404);
});

test('o preço do agendamento não muda quando o dono altera o serviço', async (t) => {
  const { chamar } = await iniciar(t);
  const token = await logar(chamar);
  const criado = await chamar('POST', '/api/agendamentos', cliente());
  await chamar('PUT', '/api/admin/servicos/2', { nome: 'Corte masculino', duracao: 30, preco_centavos: 9900 }, token);
  const consulta = await chamar('GET', `/api/agendamentos/${criado.json.codigo}`);
  assert.equal(consulta.json.preco_centavos, 4500);
});

test('área do dono exige login e bloqueia senha errada', async (t) => {
  const { chamar } = await iniciar(t);
  assert.equal((await chamar('GET', '/api/admin/agenda')).status, 401);
  assert.equal((await chamar('GET', '/api/admin/agenda', null, 'token-falso')).status, 401);
  assert.equal((await chamar('POST', '/api/admin/login', { senha: 'errada' })).status, 401);
  const token = await logar(chamar);
  assert.equal((await chamar('GET', '/api/admin/agenda', null, token)).status, 200);
});

test('depois de 5 senhas erradas o login é travado, mesmo com a senha certa', async (t) => {
  const { chamar } = await iniciar(t);
  for (let i = 0; i < 5; i++) await chamar('POST', '/api/admin/login', { senha: 'x' });
  assert.equal((await chamar('POST', '/api/admin/login', { senha: 'segredo' })).status, 429);
});

test('dono vê a agenda, conclui e cancela atendimentos', async (t) => {
  const { chamar } = await iniciar(t);
  const token = await logar(chamar);
  const a = await chamar('POST', '/api/agendamentos', cliente());
  const agenda = await chamar('GET', `/api/admin/agenda?data=${TERCA}`, null, token);
  assert.equal(agenda.json.agendamentos.length, 1);
  assert.equal(agenda.json.agendamentos[0].telefone, '81999991234');

  const concluido = await chamar('PATCH', `/api/admin/agendamentos/${a.json.id}`, { status: 'concluido' }, token);
  assert.equal(concluido.json.status, 'concluido');
  assert.equal((await chamar('PATCH', `/api/admin/agendamentos/${a.json.id}`, { status: 'xyz' }, token)).status, 400);
});

test('bloqueio tira horários da lista e não passa por cima de cliente agendado', async (t) => {
  const { chamar } = await iniciar(t);
  const token = await logar(chamar);

  const b = await chamar('POST', '/api/admin/bloqueios', { data: TERCA, inicio: '12:00', fim: '13:30', motivo: 'Almoço' }, token);
  assert.equal(b.status, 201);
  const lista = await chamar('GET', `/api/horarios?servico=2&data=${TERCA}`);
  assert.ok(!lista.json.horarios.includes('12:00'));
  assert.ok(!lista.json.horarios.includes('13:00'));
  assert.ok(lista.json.horarios.includes('13:30'));

  await chamar('POST', '/api/agendamentos', cliente({ hora: '15:00' }));
  const conflito = await chamar('POST', '/api/admin/bloqueios', { data: TERCA, inicio: '14:30', fim: '15:30' }, token);
  assert.equal(conflito.status, 409);

  assert.equal((await chamar('POST', '/api/admin/bloqueios', { data: TERCA, inicio: '16:00', fim: '15:00' }, token)).status, 400);
  assert.equal((await chamar('DELETE', `/api/admin/bloqueios/${b.json.id}`, null, token)).status, 204);
});

test('serviço desativado some da lista; serviço com histórico não pode ser excluído', async (t) => {
  const { chamar } = await iniciar(t);
  const token = await logar(chamar);

  await chamar('PUT', '/api/admin/servicos/3', { nome: 'Escova', duracao: 45, preco_centavos: 5000, ativo: false }, token);
  const ativos = await chamar('GET', '/api/servicos');
  assert.ok(!ativos.json.some((s) => s.id === 3));
  assert.equal((await chamar('POST', '/api/agendamentos', cliente({ servico_id: 3 }))).status, 404);

  await chamar('POST', '/api/agendamentos', cliente());
  assert.equal((await chamar('DELETE', '/api/admin/servicos/2', null, token)).status, 409);

  const novo = await chamar('POST', '/api/admin/servicos', { nome: 'Hidratação', duracao: 60, preco_centavos: 9000 }, token);
  assert.equal(novo.status, 201);
  assert.equal((await chamar('DELETE', `/api/admin/servicos/${novo.json.id}`, null, token)).status, 204);
  assert.equal((await chamar('POST', '/api/admin/servicos', { nome: 'X', duracao: 5, preco_centavos: -1 }, token)).status, 400);
});

test('a lista de dias marca domingo como fechado', async (t) => {
  const { chamar } = await iniciar(t);
  const r = await chamar('GET', '/api/dias?servico=2');
  assert.equal(r.json.length, 31);
  assert.equal(r.json.find((d) => d.data === DOMINGO).aberto, false);
  assert.ok(r.json.find((d) => d.data === TERCA).livres > 0);
});

test('rotas inexistentes e JSON quebrado devolvem erro claro em JSON', async (t) => {
  const { chamar, base } = await iniciar(t);
  const naoExiste = await chamar('GET', '/api/nada');
  assert.equal(naoExiste.status, 404);
  assert.equal(naoExiste.json.erro, 'Rota não encontrada.');

  const quebrado = await fetch(`${base}/api/agendamentos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{oops'
  });
  assert.equal(quebrado.status, 400);
  assert.equal((await quebrado.json()).erro, 'JSON inválido.');
});

test('não dá para reativar um agendamento cancelado se o horário já foi ocupado', async (t) => {
  const { chamar } = await iniciar(t);
  const token = await logar(chamar);

  const primeiro = await chamar('POST', '/api/agendamentos', cliente());
  await chamar('POST', `/api/agendamentos/${primeiro.json.codigo}/cancelar`);

  // outra cliente pega o horário que ficou livre
  const outra = await chamar('POST', '/api/agendamentos', cliente({ nome: 'Outra Cliente', telefone: '81977776666' }));
  assert.equal(outra.status, 201);

  const reativar = await chamar('PATCH', `/api/admin/agendamentos/${primeiro.json.id}`, { status: 'agendado' }, token);
  assert.equal(reativar.status, 409);

  // sem ninguém no caminho, reativar funciona
  await chamar('PATCH', `/api/admin/agendamentos/${outra.json.id}`, { status: 'cancelado' }, token);
  const ok = await chamar('PATCH', `/api/admin/agendamentos/${primeiro.json.id}`, { status: 'agendado' }, token);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.status, 'agendado');
});

test('10 pedidos simultâneos para o mesmo horário: só um é aceito', async (t) => {
  const { chamar } = await iniciar(t);
  const pedidos = Array.from({ length: 10 }, (_, i) =>
    chamar('POST', '/api/agendamentos', cliente({ nome: `Cliente ${i + 1}`, telefone: `819999900${String(i).padStart(2, '0')}` }))
  );
  const respostas = await Promise.all(pedidos);
  const aceitos = respostas.filter((r) => r.status === 201).length;
  const recusados = respostas.filter((r) => r.status === 409).length;
  assert.equal(aceitos, 1);
  assert.equal(recusados, 9);

  const agenda = await chamar('GET', `/api/horarios?servico=2&data=${TERCA}`);
  assert.ok(!agenda.json.horarios.includes('10:00'));
});

test('a política de segurança (CSP) é enviada nas respostas', async (t) => {
  const { base } = await iniciar(t);
  const r = await fetch(`${base}/api/config`);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-powered-by'), null);
});

test('cada serviço tem uma foto válida; o dono pode trocá-la', async (t) => {
  const { chamar } = await iniciar(t);
  const token = await logar(chamar);

  const novo = await chamar('POST', '/api/admin/servicos', { nome: 'Design de sobrancelha', duracao: 30, preco_centavos: 4000, foto: 'cilios' }, token);
  assert.equal(novo.status, 201);
  assert.equal(novo.json.foto, 'cilios');

  const trocada = await chamar('PUT', `/api/admin/servicos/${novo.json.id}`, { nome: 'Design de sobrancelha', duracao: 30, preco_centavos: 4000, foto: 'pele' }, token);
  assert.equal(trocada.json.foto, 'pele');

  const invalida = await chamar('POST', '/api/admin/servicos', { nome: 'Teste', duracao: 30, preco_centavos: 1000, foto: '../../etc/passwd' }, token);
  assert.equal(invalida.status, 400);

  // sem informar foto, usa a padrão
  const semFoto = await chamar('POST', '/api/admin/servicos', { nome: 'Sem foto', duracao: 30, preco_centavos: 1000 }, token);
  assert.equal(semFoto.json.foto, 'cabelo');
});

test('banco antigo, sem a coluna foto, é migrado sem perder serviços', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const os = require('node:os');
  const path = require('node:path');
  const fs = require('node:fs');
  const arquivo = path.join(os.tmpdir(), `migracao-${process.pid}-${Date.now()}.db`);

  const antigo = new DatabaseSync(arquivo);
  antigo.exec(`CREATE TABLE servicos (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, duracao INTEGER NOT NULL, preco_centavos INTEGER NOT NULL, ativo INTEGER NOT NULL DEFAULT 1)`);
  antigo.exec(`INSERT INTO servicos (nome, duracao, preco_centavos) VALUES ('Manicure', 45, 3500), ('Corte', 30, 4000)`);
  antigo.close();

  const banco = abrirBanco(arquivo);
  const linhas = banco.prepare('SELECT nome, foto FROM servicos ORDER BY id').all();
  banco.close();
  fs.rmSync(arquivo, { force: true });

  assert.deepEqual(linhas.map((l) => [l.nome, l.foto]), [['Manicure', 'unhas'], ['Corte', 'cabelo']]);
});

test('cada serviço do salão vem com a foto do próprio serviço', async (t) => {
  const { chamar } = await iniciar(t);
  const r = await chamar('GET', '/api/servicos');
  const foto = (nome) => r.json.find((s) => s.nome === nome).foto;
  assert.equal(foto('Corte masculino'), 'corte-masculino');
  assert.equal(foto('Escova'), 'escova');
  assert.equal(foto('Barba'), 'barba');
  assert.equal(foto('Coloração'), 'coloracao');
});

test('banco da versão anterior (foto limitada a 4 valores) é refeito sem perder agendamentos', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const os = require('node:os');
  const path = require('node:path');
  const fs = require('node:fs');
  const arquivo = path.join(os.tmpdir(), `migracao2-${process.pid}-${Date.now()}.db`);

  const antigo = new DatabaseSync(arquivo);
  antigo.exec(`
    CREATE TABLE servicos (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, duracao INTEGER NOT NULL CHECK (duracao BETWEEN 15 AND 240),
      preco_centavos INTEGER NOT NULL CHECK (preco_centavos >= 0), ativo INTEGER NOT NULL DEFAULT 1,
      foto TEXT NOT NULL DEFAULT 'cabelo' CHECK (foto IN ('cabelo', 'pele', 'unhas', 'cilios')));
    INSERT INTO servicos (nome, duracao, preco_centavos, foto) VALUES ('Barba', 30, 3000, 'cabelo'), ('Manicure', 45, 3500, 'unhas');
  `);
  antigo.close();

  const banco = abrirBanco(arquivo);
  const linhas = banco.prepare('SELECT nome, foto FROM servicos ORDER BY id').all();
  // a tabela refeita aceita as fotos novas e as chaves estrangeiras continuam valendo
  banco.prepare("UPDATE servicos SET foto = 'escova' WHERE nome = 'Barba'").run();
  const fk = banco.prepare('PRAGMA foreign_key_check').all();
  const fkLigada = banco.prepare('PRAGMA foreign_keys').get().foreign_keys;
  banco.close();
  fs.rmSync(arquivo, { force: true });

  assert.deepEqual(linhas.map((l) => [l.nome, l.foto]), [['Barba', 'barba'], ['Manicure', 'unhas']]);
  assert.equal(fk.length, 0);
  assert.equal(fkLigada, 1);
});
