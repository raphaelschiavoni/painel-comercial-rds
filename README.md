# BI de Vendas · Chatwoot

Painel de CRM que cruza o Chatwoot com a planilha de vendas e responde a pergunta central: **quanto cada atendente vende**.

Feito sob medida para a configuração da Rede dos Sonhos, onde cada conversa carrega os atributos personalizados **Valor Faturado**, **Não Venda** e **Reserva**, além do rótulo `venda_lançada`.

---

## O que ele mostra

| Bloco | Responde |
|---|---|
| KPIs | Faturamento, ticket médio, taxa de conversão, reservas, atendentes ativos |
| Ranking de atendentes | Quem vendeu quanto, com participação no total e conversão individual |
| Faturamento por dia | Curva do período, com detalhe por dia no hover |
| Faturamento por canal | Cada caixa de entrada — na prática, cada hotel |
| Motivos de não-venda | Distribuição do campo *Não Venda* |
| Últimas vendas | Fluxo cru: cliente, atendente, canal, valor, reserva |

Dois alertas aparecem sozinhos quando os dados têm buraco:

- **vendas sem atendente atribuído** — valor que não entra no ranking de ninguém;
- **conversas com rótulo de venda mas sem valor** — faturamento subestimado.

---

## Duas fontes, um painel

O seletor no topo alterna entre elas:

| Fonte | O que é | Para quê |
|---|---|---|
| **Planilha** | A planilha de vendas do Google Sheets | Histórico confiável, com `Atendente`, `Equipe` e data da venda |
| **Chatwoot** | A API do Chatwoot | Leads, taxa de conversão, canais e as vendas que ainda não entraram na planilha |

A planilha funciona sozinha — não precisa de token do Chatwoot para o painel subir com números reais.

### Como a planilha é lida

A planilha tem uma aba consolidada **mais uma aba por mês de venda**, então a mesma venda aparece em várias abas. Somar as abas cruas triplica o faturamento. O importador trata isso:

- **Deduplicação** pela identidade `(conversa, data da venda, valor)`. Duas vendas na mesma conversa em datas ou valores diferentes continuam contando como duas — são legítimas.
- **Linhas de totalizador** (sem URL de conversa) são descartadas: são somatórios que alguém deixou no meio dos dados, não vendas.
- **Valores atípicos** (acima de `LIMITE_VALOR_SUSPEITO`, padrão R$ 300 mil) e zerados saem dos totais e vão para o card **"A revisar"**, com link para a conversa.
- **Grafias divergentes** da mesma equipe (`Campo Dos Sonhos` e `campo dos sonhos`) são unificadas. Marca com maiúscula no meio, como `RelayOn`, é preservada. O mesmo vale para nomes de atendente, por prefixo — ver *Uma pessoa, um nome* mais abaixo.
- **Equipe em JSON cru** (`{"id":8,"name":"central de reservas"}`) é desembrulhada para o nome.

Para unificar pessoas escritas de formas diferentes, edite `config/apelidos.json`:

```json
{ "atendentes": { "Joyce": "Joice", "Gabrielli Berteli": "Gabrielli" } }
```

A chave é como aparece na planilha (ignora maiúscula e acento), o valor é o nome que o painel mostra. Depois, `POST /api/import-sheet`.

## Como funciona

```
Google Sheets ──▶ /api/import-sheet ──┐
                                      │
Chatwoot ──webhook──▶ /api/webhook ───┼──▶ SQLite ──▶ /api/metrics ──▶ painel
                                      │                     ▲
Chatwoot ◀──polling── agendador ──────┘           SSE /api/stream
```

- **Carga histórica** roda uma vez, na primeira subida, e se marca como concluída. Pagina de 25 em 25 com pausa de `SYNC_PAUSA_MS` entre as páginas e para em `BACKFILL_DIAS` de histórico. **Não repete em deploy** — por isso o volume persistente importa.
- **Sync incremental** a cada **5 minutos** (`SYNC_INTERVAL`) pega o que mudou na janela recente com `updated_within`: uma requisição só, sem paginação.
- **SSE** avisa o navegador quando um sync trouxe dado novo; a tela ainda recarrega sozinha a cada 5 min como rede de segurança. Nenhum dos dois fala com o Chatwoot — ambos leem o SQLite local.

**Carga sobre o Chatwoot:** 288 requisições por dia. Se precisar de menos, aumente `SYNC_INTERVAL` (o piso do agendador é 60s).

Os dados ficam num SQLite local (`data/chatwoot-bi.db`), então o painel continua respondendo mesmo se o Chatwoot estiver fora do ar, e as consultas são instantâneas independente do volume.

---

## Instalação

Requer **Node 22.5+** (usa o `node:sqlite` nativo, sem dependência compilada).

```bash
npm install
cp .env.example .env
```

Preencha o `.env`:

| Variável | Onde encontrar |
|---|---|
| `CHATWOOT_URL` | URL da instância, sem barra final |
| `CHATWOOT_ACCOUNT_ID` | Está na própria URL: `/app/accounts/<ID>/dashboard` |
| `CHATWOOT_TOKEN` | Perfil → Configurações do perfil → Token de acesso |

> Use o token de um usuário **administrador**. Com token de agente comum a API devolve apenas as conversas dele, e o ranking sai truncado.

Confirme o mapeamento antes de subir:

```bash
npm run doctor
```

Ele lista atendentes, canais, as chaves reais dos atributos personalizados e uma amostra de conversa — e imprime as linhas de `.env` já preenchidas. Copie-as.

Depois:

```bash
npm run dev
```

Abre em `http://localhost:3005`. A carga histórica começa sozinha; acompanhe o progresso no terminal.

---

## Webhook (opcional)

No Chatwoot: **Configurações → Integrações → Webhooks → Adicionar novo**.

- URL: `https://SEU-PAINEL/api/webhook?secret=O_VALOR_DE_WEBHOOK_SECRET` (sem `WEBHOOK_SECRET` no servidor o webhook responde 503)
- Eventos: `Conversa criada`, `Conversa atualizada`, `Status da conversa alterado`

O webhook deixa a atualização instantânea, mas **soma requisições**. Com o sync de 5 minutos o painel já atende bem — só ative se a atualização imediata for mesmo necessária.

---

## Acesso

O painel exige login. Sem usuário cadastrado, ninguém entra — é o padrão seguro.

```bash
npm run usuario -- raphael SuaSenhaAqui
```

Cada pessoa da equipe ganha o seu com o mesmo comando. Para trocar uma senha, rode de novo com o mesmo usuário.

As senhas ficam em `config/usuarios.json` como **hash scrypt** — nunca em texto. O arquivo está no `.gitignore`, então não vai para repositório nenhum. Se ele se perder, é só recriar os usuários.

A sessão é um cookie `httpOnly` assinado com `AUTH_SECRET`, válido por `SESSAO_HORAS` (padrão 12h). Trocar o `AUTH_SECRET` derruba todas as sessões abertas de uma vez — é o botão de pânico se um notebook for perdido.

O `middleware.ts` protege tudo antes de qualquer página renderizar. Só ficam abertos:

- `/login` e `/api/login`;
- `/api/webhook`, que se autentica pelo próprio `WEBHOOK_SECRET` (o Chatwoot não tem como mandar cookie);
- os arquivos estáticos.

Navegação sem sessão é redirecionada para o login guardando o destino; chamada de API responde `401` seco.

Senha errada e usuário inexistente devolvem **a mesma mensagem** e levam **o mesmo tempo** (roda um scrypt descartável no caso inexistente). Sem isso, dava para descobrir quem tem conta pelo tempo de resposta.

---

## Deploy (EasyPanel)

O `next.config.ts` já usa `output: 'standalone'`.

1. App Node, build `npm ci && npm run build`, start `node .next/standalone/server.js`.
2. Monte um **volume persistente** em `/app/data` e aponte `DB_PATH=/app/data/chatwoot-bi.db`.
   Sem volume, cada deploy refaz a carga histórica inteira.
3. Configure as variáveis do `.env` no painel do EasyPanel.

---

## Endpoints úteis

| Rota | Uso |
|---|---|
| `GET /api/metrics?fonte=planilha&dias=90` | JSON com todas as métricas — serve para plugar em outro BI |
| `GET /api/metrics?fonte=chatwoot&dias=30&canais=1,2` | O mesmo, lendo o Chatwoot |
| `GET /api/import-sheet` | Estado da última importação da planilha |
| `POST /api/import-sheet` | Reimporta a planilha agora |
| `GET /api/sync` | Estado da carga histórica do Chatwoot |
| `POST /api/sync?tipo=incremental` | Força um sync do Chatwoot agora |
| `POST /api/sync?tipo=backfill` | Refaz a carga histórica completa |

---

## Decisões que valem saber

**A venda é o rótulo `venda_lançada`, não o campo `Valor Faturado`.** O valor é preenchido também em orçamento que não fechou — na conferência, 741 conversas tinham valor sem estar na planilha de vendas, contra 2 que estavam. Contar por valor inflava o faturamento em cerca de 2×. O valor diz *quanto* a venda rendeu; o rótulo diz *se* ela existiu. Os orçamentos aparecem num alerta próprio, fora do faturamento.

**A unidade é a venda, não a conversa.** Foi a falha que mais custou. A fonte Chatwoot somava `conversations.value` — um valor por conversa —, mas boa parte das conversas da planilha tem mais de uma venda: o cliente reservou de novo no mesmo atendimento, e o atributo do Chatwoot guarda só um desses valores. No acumulado de 12 meses o painel perdia cerca de um terço do faturamento; na janela de 30 dias ele *sobrava*, porque jogava o valor inteiro da conversa na data de uma única venda. Hoje tudo passa pela visão `vendas` (`src/lib/db.ts`): uma linha por venda, vinda da planilha, mais a venda já marcada no Chatwoot que a planilha ainda não registrou. As duas abas fecham no centavo, e a diferença entre elas é exatamente essa cauda, declarada num alerta.

**A atribuição combina duas fontes.** O `assignee` do Chatwoot fica vazio em 72% do valor vendido, mas a planilha sabe quem foi em ~81% desses casos. O painel usa `COALESCE(assignee do Chatwoot, atendente da planilha)`, casando por ID de conversa. O balde *Sem atendente* continua no ranking de propósito, para o que sobra ficar visível — e, quando um mês inteiro está furado, o painel diz qual.

**Uma pessoa, um nome.** A planilha escreve "Nicael" numa linha e "Nicael Ometto" na outra; o Chatwoot tem a terceira grafia. Comparando texto com texto, a mesma pessoa virava duas linhas no ranking e a variante que não batia com nenhum usuário do Chatwoot era acusada de ter saído da empresa — oito pessoas marcadas por engano. A tabela `identidades` (`src/lib/identidade.ts`) traduz toda grafia conhecida para um nome só: agrupa pelo primeiro nome e funde quando uma grafia é **prefixo** da outra, de forma transitiva. Dois nomes completos que só dividem o começo nunca se fundem, e se dois usuários do Chatwoot dividem o primeiro nome ("Sérgio" e "Sergio Franco" são duas pessoas) o grupo inteiro fica intocado. O `apelidos.json` vence a regra automática, para juntar ou separar na mão.

**Origem no lugar de equipe.** A coluna `Equipe` trocou de significado em abril de 2026: antes guardava o setor ("central de reservas", "campo dos sonhos"), depois passou a guardar quem atendeu — RelayOn (terceirizada) ou Rede dos Sonhos (equipe própria). Somar as duas taxonomias no mesmo gráfico não dizia nada. A visão `vendas_planilha` resolve a origem: o rótulo novo quando existe; senão a origem predominante do próprio atendente; senão a casa, quando a pessoa nunca aparece sob a RelayOn ou quando a venda é anterior à primeira venda RelayOn. O recorte por hotel continua vindo dos rótulos `cas`/`cos`/`pas`/`pos`/`tes`, que são independentes dessa coluna.

**Lead é pessoa, não conversa.** A demanda chega pela conversa, mas quem já comprou volta a escrever: são 1,38 conversa por contato. Contar conversa como lead afunda a conversão (5,6% em vez dos 8,0% reais). Lead = contato distinto que procurou um canal comercial. Caixas de RH e Compras ficam fora, via `CAIXAS_NAO_COMERCIAIS`.

**Quem não tem usuário no Chatwoot continua no histórico, marcado.** O painel compara com a lista de usuários que o Chatwoot devolve hoje; quem não está lá ganha o selo *fora do Chatwoot*. O selo não diz "saiu da empresa", porque o painel não sabe disso: pode ser quem saiu, pode ser uma conta que nunca existiu ali. Remover essas vendas distorceria os totais do período; escondê-las faria alguém achar que a pessoa parou de vender.

**Nenhum eixo duplo.** Faturamento e quantidade de vendas têm escalas diferentes; a quantidade aparece na dica do gráfico e na tabela, nunca como segundo eixo.

**Valores são lidos com tolerância de formato.** `3000`, `"3000"`, `"R$ 3.000,00"` e `"1.500,50"` todos viram número corretamente.
