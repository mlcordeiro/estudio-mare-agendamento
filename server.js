const path = require('node:path');
const { abrirBanco } = require('./src/banco');
const { criarApp } = require('./src/app');

const PORT = process.env.PORT || 3000;
const senhaAdmin = process.env.ADMIN_SENHA || 'admin123';

if (!process.env.ADMIN_SENHA) {
  console.warn(
    'Aviso: usando a senha de demonstração "admin123". Defina ADMIN_SENHA antes de publicar o site.'
  );
}

const banco = abrirBanco(process.env.DB_PATH || path.join(__dirname, 'agenda.db'));

const app = criarApp({
  banco,
  senhaAdmin,
  whatsapp: process.env.SALAO_WHATSAPP || '5581999990000',
  nomeSalao: process.env.SALAO_NOME || 'Estúdio Maré'
});

app.listen(PORT, () => {
  console.log(`Agendamento rodando em http://localhost:${PORT}`);
  console.log(`Painel do dono em http://localhost:${PORT}/admin.html`);
});
