const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const R = require('./regras');
const { FOTOS } = require('./banco');

const STATUS = ['agendado', 'concluido', 'cancelado'];
const MAX_AGENDAMENTOS_ATIVOS_POR_TELEFONE = 3;

class ErroDeNegocio extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}

// `relogio` e `banco` são injetados para os testes controlarem o tempo e usarem banco em memória
function criarApp({
  banco,
  relogio = () => new Date(),
  senhaAdmin = 'admin123',
  whatsapp = '5581999990000',
  nomeSalao = 'Estúdio Maré'
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));

  // Cabeçalhos de segurança. A CSP só deixa carregar recursos do próprio site.
  app.use((req, res, next) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  const agora = () => R.agoraNoFuso(relogio());

  // ---------- Acesso ao banco ----------
  const q = {
    servicoAtivo: banco.prepare('SELECT * FROM servicos WHERE id = ? AND ativo = 1'),
    servico: banco.prepare('SELECT * FROM servicos WHERE id = ?'),
    ocupadosAgenda: banco.prepare(
      "SELECT inicio, fim FROM agendamentos WHERE data = ? AND status != 'cancelado'"
    ),
    ocupadosBloqueio: banco.prepare('SELECT inicio, fim FROM bloqueios WHERE data = ?')
  };

  function ocupadosDoDia(data) {
    return [...q.ocupadosAgenda.all(data), ...q.ocupadosBloqueio.all(data)];
  }

  function horariosDoDia(data, duracao) {
    return R.horariosLivres({ data, duracao, ocupados: ocupadosDoDia(data), agora: agora() });
  }

  const formatarAgendamento = (a) => ({
    id: a.id,
    codigo: a.codigo,
    servico: a.servico_nome,
    duracao: a.duracao,
    preco_centavos: a.preco_centavos,
    data: a.data,
    hora: R.paraHHMM(a.inicio),
    hora_fim: R.paraHHMM(a.fim),
    cliente: a.cliente_nome,
    telefone: a.telefone,
    status: a.status
  });

  function buscarServicoAtivo(id) {
    const s = q.servicoAtivo.get(Number(id));
    if (!s) throw new ErroDeNegocio(404, 'Serviço não encontrado.');
    return s;
  }

  // ---------- API pública ----------
  app.get('/api/config', (req, res) => {
    res.json({
      nome: nomeSalao,
      whatsapp,
      abre: R.paraHHMM(R.CONFIG.abre),
      fecha: R.paraHHMM(R.CONFIG.fecha),
      diasAbertos: R.CONFIG.diasAbertos,
      diasNaFrente: R.CONFIG.diasNaFrente
    });
  });

  app.get('/api/servicos', (req, res) => {
    res.json(
      banco.prepare('SELECT id, nome, duracao, preco_centavos, foto FROM servicos WHERE ativo = 1 ORDER BY id').all()
    );
  });

  // Dias da janela de agendamento, dizendo quais têm horário livre para o serviço
  app.get('/api/dias', (req, res) => {
    const servico = buscarServicoAtivo(req.query.servico);
    const hoje = agora().data;
    const dias = [];
    for (let i = 0; i <= R.CONFIG.diasNaFrente; i++) {
      const data = R.somarDias(hoje, i);
      const aberto = R.diaAberto(data);
      const livres = aberto ? horariosDoDia(data, servico.duracao).length : 0;
      dias.push({ data, aberto, livres });
    }
    res.json(dias);
  });

  app.get('/api/horarios', (req, res) => {
    const servico = buscarServicoAtivo(req.query.servico);
    const data = String(req.query.data || '');
    if (!R.dataValida(data)) throw new ErroDeNegocio(400, 'Data inválida.');
    res.json({ data, horarios: horariosDoDia(data, servico.duracao) });
  });

  app.post('/api/agendamentos', (req, res) => {
    const corpo = req.body || {};
    const servico = buscarServicoAtivo(corpo.servico_id);
    const data = String(corpo.data || '');
    const hora = String(corpo.hora || '');
    const nome = String(corpo.nome || '').trim().replace(/\s+/g, ' ');
    const telefone = R.limparTelefone(corpo.telefone).replace(/^55(?=\d{10,11}$)/, '');

    if (!R.dataValida(data)) throw new ErroDeNegocio(400, 'Escolha uma data válida.');
    if (Number.isNaN(R.paraMinutos(hora))) throw new ErroDeNegocio(400, 'Escolha um horário.');
    if (nome.length < 2 || nome.length > 80) {
      throw new ErroDeNegocio(400, 'Informe seu nome (de 2 a 80 caracteres).');
    }
    if (!R.telefoneValido(telefone)) {
      throw new ErroDeNegocio(400, 'Informe um telefone com DDD, por exemplo (81) 99999-1234.');
    }

    const inicio = R.paraMinutos(hora);
    const fim = inicio + servico.duracao;

    // BEGIN IMMEDIATE trava o banco para escrita: duas pessoas não conseguem
    // reservar o mesmo horário ao mesmo tempo (a checagem e o INSERT são uma operação só).
    banco.exec('BEGIN IMMEDIATE');
    try {
      if (!horariosDoDia(data, servico.duracao).includes(hora)) {
        throw new ErroDeNegocio(409, 'Esse horário não está mais disponível. Escolha outro.');
      }

      const { ativos } = banco
        .prepare(
          "SELECT COUNT(*) AS ativos FROM agendamentos WHERE telefone = ? AND status = 'agendado' AND data >= ?"
        )
        .get(telefone, agora().data);
      if (ativos >= MAX_AGENDAMENTOS_ATIVOS_POR_TELEFONE) {
        throw new ErroDeNegocio(
          400,
          `Você já tem ${MAX_AGENDAMENTOS_ATIVOS_POR_TELEFONE} agendamentos ativos. Cancele um para marcar outro.`
        );
      }

      let criado = null;
      for (let tentativa = 0; tentativa < 5 && !criado; tentativa++) {
        try {
          const info = banco
            .prepare(
              `INSERT INTO agendamentos
                 (codigo, servico_id, servico_nome, duracao, preco_centavos, data, inicio, fim, cliente_nome, telefone)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              R.gerarCodigo(),
              servico.id,
              servico.nome,
              servico.duracao,
              servico.preco_centavos,
              data,
              inicio,
              fim,
              nome,
              telefone
            );
          criado = banco.prepare('SELECT * FROM agendamentos WHERE id = ?').get(info.lastInsertRowid);
        } catch (e) {
          if (!String(e.message).includes('UNIQUE')) throw e; // só repete se o código colidiu
        }
      }
      if (!criado) throw new Error('Não foi possível gerar um código único.');

      banco.exec('COMMIT');
      res.status(201).json(formatarAgendamento(criado));
    } catch (e) {
      banco.exec('ROLLBACK');
      throw e;
    }
  });

  app.get('/api/agendamentos/:codigo', (req, res) => {
    const a = banco
      .prepare('SELECT * FROM agendamentos WHERE codigo = ?')
      .get(String(req.params.codigo).toUpperCase());
    if (!a) throw new ErroDeNegocio(404, 'Não encontramos um agendamento com esse código.');
    // Quem tem o código vê o agendamento, mas não o telefone nem o sobrenome do cliente
    const { telefone, ...publico } = formatarAgendamento(a);
    res.json({ ...publico, cliente: a.cliente_nome.split(' ')[0] });
  });

  app.post('/api/agendamentos/:codigo/cancelar', (req, res) => {
    const codigo = String(req.params.codigo).toUpperCase();
    const a = banco.prepare('SELECT * FROM agendamentos WHERE codigo = ?').get(codigo);
    if (!a) throw new ErroDeNegocio(404, 'Não encontramos um agendamento com esse código.');
    if (a.status !== 'agendado') {
      throw new ErroDeNegocio(409, a.status === 'cancelado' ? 'Esse agendamento já foi cancelado.' : 'Esse atendimento já foi concluído.');
    }
    banco.prepare("UPDATE agendamentos SET status = 'cancelado' WHERE id = ?").run(a.id);
    res.json(formatarAgendamento({ ...a, status: 'cancelado' }));
  });

  // ---------- Área do dono ----------
  const tokens = new Map(); // token -> expira em (ms)
  const tentativas = new Map(); // ip -> { n, ate }
  const hashSenha = (s) => crypto.createHash('sha256').update(String(s)).digest();

  app.post('/api/admin/login', (req, res) => {
    const ip = req.ip;
    const t = tentativas.get(ip);
    const agoraMs = relogio().getTime();
    if (t && t.ate > agoraMs && t.n >= 5) {
      throw new ErroDeNegocio(429, 'Muitas tentativas. Aguarde um minuto e tente de novo.');
    }

    const ok = crypto.timingSafeEqual(hashSenha(req.body?.senha), hashSenha(senhaAdmin));
    if (!ok) {
      const atual = t && t.ate > agoraMs ? t : { n: 0, ate: agoraMs + 60_000 };
      atual.n += 1;
      tentativas.set(ip, atual);
      throw new ErroDeNegocio(401, 'Senha incorreta.');
    }

    tentativas.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    tokens.set(token, agoraMs + 8 * 60 * 60 * 1000);
    res.json({ token });
  });

  function exigirDono(req, res, next) {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    const expira = tokens.get(token);
    if (!expira || expira < relogio().getTime()) {
      tokens.delete(token);
      return next(new ErroDeNegocio(401, 'Sessão expirada. Entre de novo.'));
    }
    next();
  }
  app.use('/api/admin', exigirDono);

  app.get('/api/admin/agenda', (req, res) => {
    const data = String(req.query.data || agora().data);
    if (!R.dataValida(data)) throw new ErroDeNegocio(400, 'Data inválida.');
    const agendamentos = banco
      .prepare("SELECT * FROM agendamentos WHERE data = ? ORDER BY inicio")
      .all(data)
      .map(formatarAgendamento);
    const bloqueios = banco
      .prepare('SELECT * FROM bloqueios WHERE data = ? ORDER BY inicio')
      .all(data)
      .map((b) => ({ id: b.id, data: b.data, inicio: R.paraHHMM(b.inicio), fim: R.paraHHMM(b.fim), motivo: b.motivo }));
    res.json({ data, aberto: R.diaAberto(data), agendamentos, bloqueios });
  });

  app.patch('/api/admin/agendamentos/:id', (req, res) => {
    const status = String(req.body?.status || '');
    if (!STATUS.includes(status)) throw new ErroDeNegocio(400, 'Status inválido.');
    const id = Number(req.params.id);
    const atual = banco.prepare('SELECT * FROM agendamentos WHERE id = ?').get(id);
    if (!atual) throw new ErroDeNegocio(404, 'Agendamento não encontrado.');

    // Reativar um cancelado só vale se ninguém ocupou o horário nesse meio-tempo
    if (atual.status === 'cancelado' && status !== 'cancelado') {
      const ocupados = [
        ...banco
          .prepare("SELECT inicio, fim FROM agendamentos WHERE data = ? AND status != 'cancelado' AND id != ?")
          .all(atual.data, id),
        ...q.ocupadosBloqueio.all(atual.data)
      ];
      if (R.conflita(atual.inicio, atual.fim, ocupados)) {
        throw new ErroDeNegocio(409, 'Esse horário já foi ocupado por outro agendamento ou bloqueio.');
      }
    }

    banco.prepare('UPDATE agendamentos SET status = ? WHERE id = ?').run(status, id);
    res.json(formatarAgendamento({ ...atual, status }));
  });

  app.post('/api/admin/bloqueios', (req, res) => {
    const { data, motivo } = req.body || {};
    const inicio = R.paraMinutos(req.body?.inicio);
    const fim = R.paraMinutos(req.body?.fim);
    if (!R.dataValida(data)) throw new ErroDeNegocio(400, 'Data inválida.');
    if (Number.isNaN(inicio) || Number.isNaN(fim) || fim <= inicio) {
      throw new ErroDeNegocio(400, 'O horário final precisa ser depois do inicial.');
    }
    const conflitos = q.ocupadosAgenda.all(data);
    if (R.conflita(inicio, fim, conflitos)) {
      throw new ErroDeNegocio(409, 'Já há clientes agendados nesse período. Cancele os agendamentos antes de bloquear.');
    }
    const info = banco
      .prepare('INSERT INTO bloqueios (data, inicio, fim, motivo) VALUES (?, ?, ?, ?)')
      .run(data, inicio, fim, String(motivo || '').trim().slice(0, 80));
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  app.delete('/api/admin/bloqueios/:id', (req, res) => {
    const info = banco.prepare('DELETE FROM bloqueios WHERE id = ?').run(Number(req.params.id));
    if (info.changes === 0) throw new ErroDeNegocio(404, 'Bloqueio não encontrado.');
    res.status(204).end();
  });

  function lerServico(corpo) {
    const nome = String(corpo?.nome || '').trim();
    const duracao = Number(corpo?.duracao);
    const preco = Number(corpo?.preco_centavos);
    const foto = String(corpo?.foto || 'cabelo');
    if (!FOTOS.includes(foto)) throw new ErroDeNegocio(400, 'Escolha uma das fotos disponíveis.');
    if (nome.length < 2 || nome.length > 60) throw new ErroDeNegocio(400, 'O nome deve ter de 2 a 60 caracteres.');
    if (!Number.isInteger(duracao) || duracao < 15 || duracao > 240) {
      throw new ErroDeNegocio(400, 'A duração deve ser de 15 a 240 minutos.');
    }
    if (!Number.isInteger(preco) || preco < 0) throw new ErroDeNegocio(400, 'Informe um preço válido.');
    return { nome, duracao, preco, foto, ativo: corpo?.ativo === false ? 0 : 1 };
  }

  app.get('/api/admin/servicos', (req, res) => {
    res.json(banco.prepare('SELECT * FROM servicos ORDER BY id').all());
  });

  app.post('/api/admin/servicos', (req, res) => {
    const s = lerServico(req.body);
    const info = banco
      .prepare('INSERT INTO servicos (nome, duracao, preco_centavos, ativo, foto) VALUES (?, ?, ?, ?, ?)')
      .run(s.nome, s.duracao, s.preco, s.ativo, s.foto);
    res.status(201).json(q.servico.get(info.lastInsertRowid));
  });

  app.put('/api/admin/servicos/:id', (req, res) => {
    if (!q.servico.get(Number(req.params.id))) throw new ErroDeNegocio(404, 'Serviço não encontrado.');
    const s = lerServico(req.body);
    banco
      .prepare('UPDATE servicos SET nome = ?, duracao = ?, preco_centavos = ?, ativo = ?, foto = ? WHERE id = ?')
      .run(s.nome, s.duracao, s.preco, s.ativo, s.foto, Number(req.params.id));
    res.json(q.servico.get(Number(req.params.id)));
  });

  app.delete('/api/admin/servicos/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!q.servico.get(id)) throw new ErroDeNegocio(404, 'Serviço não encontrado.');
    const { usos } = banco.prepare('SELECT COUNT(*) AS usos FROM agendamentos WHERE servico_id = ?').get(id);
    if (usos > 0) {
      throw new ErroDeNegocio(409, 'Esse serviço já tem agendamentos. Oculte-o em vez de excluir.');
    }
    banco.prepare('DELETE FROM servicos WHERE id = ?').run(id);
    res.status(204).end();
  });

  // ---------- Arquivos do site e tratamento de erros ----------
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.use('/api', (req, res) => res.status(404).json({ erro: 'Rota não encontrada.' }));

  app.use((err, req, res, next) => {
    if (err instanceof ErroDeNegocio) return res.status(err.status).json({ erro: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ erro: 'JSON inválido.' });
    console.error(err);
    res.status(500).json({ erro: 'Erro interno. Tente de novo em instantes.' });
  });

  return app;
}

module.exports = { criarApp };
