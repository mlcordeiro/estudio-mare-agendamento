// Banco SQLite (módulo nativo node:sqlite, Node 22.13+)
const { DatabaseSync } = require('node:sqlite');

// Cada serviço usa uma das fotos de public/img
const FOTOS = ['cabelo', 'corte-masculino', 'escova', 'barba', 'coloracao', 'pele', 'unhas', 'cilios'];

const SERVICOS_INICIAIS = [
  ['Corte feminino', 60, 8000, 'cabelo'],
  ['Corte masculino', 30, 4500, 'corte-masculino'],
  ['Escova', 45, 5000, 'escova'],
  ['Manicure', 45, 3500, 'unhas'],
  ['Barba', 30, 3000, 'barba'],
  ['Coloração', 120, 18000, 'coloracao'],
  ['Limpeza de pele', 60, 12000, 'pele'],
  ['Alongamento de cílios', 120, 15000, 'cilios']
];

function abrirBanco(caminho = ':memory:') {
  const db = new DatabaseSync(caminho);
  db.exec('PRAGMA foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS servicos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      duracao INTEGER NOT NULL CHECK (duracao BETWEEN 15 AND 240),
      preco_centavos INTEGER NOT NULL CHECK (preco_centavos >= 0),
      ativo INTEGER NOT NULL DEFAULT 1,
      foto TEXT NOT NULL DEFAULT 'cabelo'
    );

    -- Nome, duração e preço do serviço são copiados para o agendamento:
    -- se o dono mudar o preço depois, o que o cliente marcou não muda.
    CREATE TABLE IF NOT EXISTS agendamentos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo TEXT NOT NULL UNIQUE,
      servico_id INTEGER NOT NULL REFERENCES servicos(id),
      servico_nome TEXT NOT NULL,
      duracao INTEGER NOT NULL,
      preco_centavos INTEGER NOT NULL,
      data TEXT NOT NULL,
      inicio INTEGER NOT NULL,
      fim INTEGER NOT NULL,
      cliente_nome TEXT NOT NULL,
      telefone TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'agendado'
        CHECK (status IN ('agendado', 'concluido', 'cancelado')),
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_agendamentos_data ON agendamentos (data);

    CREATE TABLE IF NOT EXISTS bloqueios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      data TEXT NOT NULL,
      inicio INTEGER NOT NULL,
      fim INTEGER NOT NULL,
      motivo TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_bloqueios_data ON bloqueios (data);
  `);

  // Migração: bancos criados antes da coluna "foto" ganham a coluna sem perder dados
  const colunas = db.prepare('PRAGMA table_info(servicos)').all().map((c) => c.name);
  if (!colunas.includes('foto')) {
    db.exec("ALTER TABLE servicos ADD COLUMN foto TEXT NOT NULL DEFAULT 'cabelo'");
    db.exec("UPDATE servicos SET foto = 'unhas' WHERE nome LIKE '%manicure%' OR nome LIKE '%unha%'");
  }

  // Migração: a primeira versão limitava a foto a 4 valores com um CHECK no banco.
  // A lista agora é validada pelo servidor (FOTOS), então a tabela é refeita sem o CHECK
  // e os serviços já conhecidos ganham a foto própria.
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'servicos'").get();
  if (/CHECK\s*\(\s*foto\s+IN/i.test(sql)) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`
      BEGIN;
      CREATE TABLE servicos_nova (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        duracao INTEGER NOT NULL CHECK (duracao BETWEEN 15 AND 240),
        preco_centavos INTEGER NOT NULL CHECK (preco_centavos >= 0),
        ativo INTEGER NOT NULL DEFAULT 1,
        foto TEXT NOT NULL DEFAULT 'cabelo'
      );
      INSERT INTO servicos_nova SELECT id, nome, duracao, preco_centavos, ativo, foto FROM servicos;
      DROP TABLE servicos;
      ALTER TABLE servicos_nova RENAME TO servicos;
      UPDATE servicos SET foto = 'corte-masculino' WHERE foto = 'cabelo' AND nome = 'Corte masculino';
      UPDATE servicos SET foto = 'escova' WHERE foto = 'cabelo' AND nome = 'Escova';
      UPDATE servicos SET foto = 'barba' WHERE foto = 'cabelo' AND nome = 'Barba';
      UPDATE servicos SET foto = 'coloracao' WHERE foto = 'cabelo' AND nome = 'Coloração';
      COMMIT;
    `);
    db.exec('PRAGMA foreign_keys = ON');
  }

  const { total } = db.prepare('SELECT COUNT(*) AS total FROM servicos').get();
  if (total === 0) {
    const inserir = db.prepare(
      'INSERT INTO servicos (nome, duracao, preco_centavos, foto) VALUES (?, ?, ?, ?)'
    );
    SERVICOS_INICIAIS.forEach((s) => inserir.run(...s));
  }

  return db;
}

module.exports = { abrirBanco, FOTOS };
