# Publicar no EasyPanel

O projeto já está commitado e empacotado. Falta levá-lo ao servidor.

---

## 1. Mandar o código para o GitHub

Não tenho como criar o repositório daqui (o `gh` não está instalado nesta máquina). Crie um **repositório privado** em github.com — sugestão de nome: `painel-comercial-rds` — **sem** README, .gitignore ou licença, e rode:

```bash
cd chatwoot-bi
git remote add origin https://github.com/raphaelschiavoni/painel-comercial-rds.git
git push -u origin main
```

> Privado, não público. O repositório não contém segredo nenhum — `.env`, `usuarios.json` e o banco estão fora —, mas ele descreve a estrutura comercial da rede.

---

## 2. Criar o app no EasyPanel

**Novo serviço → App**, apontando para o repositório.

| Campo | Valor |
|---|---|
| Fonte | GitHub, branch `main` |
| Build | **Dockerfile** (o `Dockerfile` na raiz) |
| Porta | `3005` |

Nada de comando de build ou start: o Dockerfile já resolve.

---

## 3. Montar o volume — o passo que não pode ser pulado

**Volumes → Adicionar**, com destino:

```
/app/data
```

Dentro dele ficam o banco e os arquivos de configuração (usuários e apelidos). Sem esse volume, **cada deploy apaga tudo e a carga histórica varre as 123 mil conversas do Chatwoot outra vez** — exatamente o que seu time pediu para evitar.

---

## 4. Variáveis de ambiente

Abra o arquivo **`.env.producao`** (na pasta do projeto, aqui na sua máquina) e cole o conteúdo no campo de variáveis do EasyPanel. Ele já vem com `DB_PATH` e `CONFIG_DIR` apontando para dentro do volume.

Esse arquivo tem o token do Chatwoot e a chave de sessão — não vai para o git, não mande por e-mail ou WhatsApp.

Duas variáveis são de **compilação**, não de execução, porque entram no bundle do navegador. Se quiser mudar o título ou o intervalo da tela, use *Build Args*:

```
NEXT_PUBLIC_PAINEL_TITULO=Painel Comercial
NEXT_PUBLIC_POLL_SEGUNDOS=300
```

Os valores padrão já são esses — só mexa se quiser outro texto.

---

## 5. Subir o banco para o volume

Na sua máquina o arquivo está em `chatwoot-bi/data/chatwoot-bi.db.gz` (**7,2 MB** compactado, 21 MB abertos) — 93.239 conversas, 246 dias de histórico.

Faça o primeiro deploy, deixe o container subir, e então envie o arquivo. Pelo terminal da VPS:

```bash
scp data/chatwoot-bi.db.gz usuario@SEU-SERVIDOR:/tmp/
```

E dentro do servidor, com o container parado:

```bash
gunzip -c /tmp/chatwoot-bi.db.gz > /caminho/do/volume/chatwoot-bi.db
```

O EasyPanel mostra o caminho real do volume no host. Se preferir, o painel dele também tem um explorador de arquivos — dá para enviar por ali.

**Se você pular esta etapa**, o painel sobe funcionando (a planilha não depende do banco), mas a aba Chatwoot começa vazia e dispara a varredura completa. O `entrypoint` avisa nos logs quando isso acontece.

---

## 6. Levar os usuários

O usuário **`admin@rededossonhos.com.br`** já está criado e testado aqui na sua máquina, em `config/usuarios.json`. O arquivo guarda só o hash scrypt — a senha em texto não existe em lugar nenhum.

Envie esse arquivo junto com o banco, para dentro do volume:

```
/app/data/config/usuarios.json
```

Como alternativa, crie direto no terminal do container:

```bash
node scripts/usuario.mjs admin@rededossonhos.com.br SuaSenhaAqui
```

Use o mesmo comando para cada pessoa da equipe, ou para trocar uma senha. Como fica dentro do volume, sobrevive aos deploys.

> **Troque essa senha depois do primeiro acesso.** Ela foi digitada numa conversa, e conversa fica gravada. Enquanto isso não acontece, ela é a chave do faturamento inteiro da rede.

---

## 7. Domínio e HTTPS

Aponte um subdomínio (ex.: `painel.rededossonhos.com.br`) e ative o certificado no EasyPanel.

O HTTPS **é necessário**: o cookie de sessão usa `secure` em produção e o navegador não o envia por HTTP. Sem certificado, o login entra em laço — loga e volta para a tela de login.

---

## Conferir se subiu bem

```bash
curl -I https://painel.rededossonhos.com.br/          # 307 para /login
curl -s https://painel.rededossonhos.com.br/api/metrics   # {"erro":"nao autenticado"}
```

Nos logs do container, na primeira subida:

```
[painel] config inicial: /app/data/config/apelidos.json
[chatwoot-bi] planilha importada: 4432 vendas em 12 abas
```

Se aparecer `AVISO: banco nao encontrado`, o passo 5 não foi feito.

---

## Depois de publicado

- **Trocar senha de alguém:** rodar o comando do passo 6 de novo com o mesmo usuário.
- **Derrubar todas as sessões:** trocar o `AUTH_SECRET` e redeployar.
- **Reimportar a planilha na hora:** `POST /api/import-sheet` (precisa de sessão).
- **Carga sobre o Chatwoot:** 288 requisições por dia. Para reduzir, aumente `SYNC_INTERVAL`.

O webhook do Chatwoot fica **desligado** de propósito — ele somaria requisições, e com o sync de 5 minutos não faz falta.
