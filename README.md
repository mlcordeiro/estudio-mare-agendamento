# Estúdio Maré: agendamento online para salão

Sistema de agendamento para um salão de beleza (fictício, em Boa Viagem, no Recife). O cliente escolhe o serviço, vê só os **horários realmente livres** e reserva em três passos. O dono acompanha a agenda do dia, bloqueia horários e cuida dos serviços em um painel protegido por senha.

![Capa do site](docs/capa.png)

![Tela de agendamento do cliente](docs/cliente.png)

## O problema

Muitos salões e barbearias pequenos marcam horário por WhatsApp. Isso gera mensagens sem resposta, horários marcados duas vezes e tempo gasto repondo "tem vaga amanhã?". Aqui o cliente vê a disponibilidade na hora e o dono não precisa responder nada para confirmar.

<!--
  Se você conversou com alguém que tem esse problema, conte aqui em 2 ou 3 linhas
  (quem é, o que ela/ele disse, o que mudou no projeto por causa disso).
  Isso mostra pensamento de produto. Só escreva se for verdade.
-->

## Funcionalidades

**Para o cliente**
- Capa de abertura com o nome do salão, fotos em gradiente e o botão "Agendar serviço", que leva aos passos do agendamento
- Agendamento em 3 passos, com um "ticket" que mostra serviço, dia, horário e preço enquanto ele escolhe
- A foto do painel muda conforme o serviço (cabelo, corte masculino, escova, barba, coloração, pele, unhas, cílios) e se dissolve no preto do painel com um gradiente de opacidade (fotos em preto e branco, para combinar com a identidade)
- Só aparecem horários que cabem na duração do serviço e não colidem com outro atendimento ou bloqueio
- Código de 8 caracteres para consultar ou cancelar o agendamento depois
- Botão que abre o WhatsApp com a mensagem de confirmação pronta
- Arquivo `.ics` para salvar o horário no calendário do celular
- Funciona bem no celular e pelo teclado

**Para o dono** (`/admin.html`, sem link na tela do cliente)
- Agenda por dia, com marcar como concluído e cancelar
- Bloqueio de horários (almoço, folga, compromisso), sem permitir bloquear por cima de cliente agendado
- Cadastro, edição, ocultação e exclusão de serviços, escolhendo a foto de cada um
- Link direto para o WhatsApp de cada cliente

![Painel do dono](docs/painel.png)

## Regras de negócio

- Atendimentos começam de 30 em 30 minutos, de segunda a sábado, das 9h às 18h
- Um serviço de 2 horas não pode começar tão tarde que termine depois do fechamento
- Dois clientes nunca ficam com o mesmo horário: a checagem e a gravação acontecem juntas, dentro de uma transação (`BEGIN IMMEDIATE`)
- Hoje, só aparecem horários com pelo menos 30 minutos de antecedência, no fuso de Recife, mesmo que o servidor esteja em outro fuso
- Cada telefone pode ter no máximo 3 agendamentos ativos
- Nome, duração e preço do serviço são copiados para o agendamento: se o dono mudar o preço depois, o que a cliente marcou não muda
- Serviço com histórico de agendamentos não é excluído, só ocultado
- Um agendamento cancelado só pode ser reativado se ninguém tiver ocupado o horário nesse meio-tempo

## Tecnologias

| Camada | Tecnologias |
| --- | --- |
| Front-end | HTML5, CSS3 (grid, flexbox, variáveis, `<dialog>`), JavaScript puro (`fetch`, `async/await`) |
| Back-end | Node.js, Express, API REST |
| Banco de dados | SQLite (módulo nativo `node:sqlite`) |
| Testes | `node:test`: 14 testes das regras de horário e 21 testes da API, de ponta a ponta |
| Fontes e imagens | Archivo, com eixo de largura (hospedada no projeto); ondas e favicon em SVG; fotos em WebP, recortadas e otimizadas (cerca de 400 KB no total) |

## Como rodar

Requisito: **Node.js 22.13 ou superior**.

```bash
git clone https://github.com/mlcordeiro/estudio_mare_agendamento.git
cd estudio_mare_agendamento
npm install
npm start
```

- Site do cliente: http://localhost:3000
- Painel do dono: http://localhost:3000/admin.html (senha de demonstração: `admin123`)

Variáveis de ambiente opcionais:

| Variável | Para que serve | Padrão |
| --- | --- | --- |
| `PORT` | Porta do servidor | `3000` |
| `ADMIN_SENHA` | Senha do painel do dono | `admin123` (só para demonstração) |
| `SALAO_NOME` | Nome exibido no site | `Estúdio Maré` |
| `SALAO_WHATSAPP` | Número do WhatsApp com DDI e DDD, só dígitos | `5581999990000` |
| `DB_PATH` | Caminho do arquivo do banco | `./agenda.db` |

Exemplo: `ADMIN_SENHA="uma-senha-forte" SALAO_WHATSAPP=5581988887777 npm start`

## Testes

```bash
npm test
```

Os testes das regras são funções puras e rodam sem banco. Os testes da API sobem o servidor com banco em memória e um relógio controlado, então não dependem do dia em que são executados.

## API

**Pública**

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/config` | Nome do salão, WhatsApp e horário de funcionamento |
| GET | `/api/servicos` | Serviços visíveis |
| GET | `/api/dias?servico=ID` | Próximos 30 dias, com quantos horários livres cada um tem |
| GET | `/api/horarios?servico=ID&data=AAAA-MM-DD` | Horários livres do dia |
| POST | `/api/agendamentos` | Cria um agendamento (`409` se o horário foi ocupado) |
| GET | `/api/agendamentos/:codigo` | Consulta por código (sem telefone e sem sobrenome) |
| POST | `/api/agendamentos/:codigo/cancelar` | Cancela pelo código |

**Dono** (cabeçalho `Authorization: Bearer <token>`, obtido em `POST /api/admin/login`)

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/admin/agenda?data=` | Agendamentos e bloqueios do dia |
| PATCH | `/api/admin/agendamentos/:id` | Muda o status (agendado, concluído, cancelado) |
| POST / DELETE | `/api/admin/bloqueios` | Cria ou remove bloqueios |
| GET / POST / PUT / DELETE | `/api/admin/servicos` | CRUD de serviços |

## Créditos das fotos

Fotos do Pexels, de Oleksandra, Polina Tankilevitch, RDNE Stock project, th2city e cottonbro studio. A licença do Pexels permite o uso em projetos como este.

## Segurança

- Todo texto do usuário entra na página com `textContent`, nunca como HTML (sem XSS)
- Consultas SQL parametrizadas (sem SQL injection)
- Política de segurança de conteúdo (CSP) que só permite recursos do próprio site
- Login do dono com comparação de tempo constante, limite de 5 tentativas por minuto e sessão que expira em 8 horas
- O código do agendamento usa um alfabeto sem caracteres ambíguos (sem 0/O, 1/I/L)

## Limitações conhecidas

- A sessão do dono fica na memória do servidor: reiniciar o servidor desconecta o dono
- O limite de tentativas de login também fica na memória e é por IP
- Há uma única profissional: dois atendimentos não podem acontecer ao mesmo tempo
- Não há lembrete automático por WhatsApp ou e-mail

## O que aprendi

- Modelar horários como intervalos e evitar conflitos de forma que **dois pedidos simultâneos não reservem o mesmo horário**
- Separar regras de negócio em funções puras para testá-las sem banco nem servidor
- Trabalhar com datas e fusos sem deixar o fuso do servidor ou do navegador mudar o dia
- Aplicar gradientes de opacidade (`mask-image`) para integrar fotos ao layout sem perder a legibilidade do texto
- Migrar um banco já existente ao adicionar uma coluna, sem perder dados
- Escrever testes que realmente falham quando a regra quebra (testei alterando o código de propósito)
- Construir um painel administrativo com autenticação, e tratar o que acontece quando a sessão expira

