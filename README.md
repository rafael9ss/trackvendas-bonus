# TrackVendas

> **Para quem comprou:** você não precisa entender este arquivo. Abra o Claude Code ou o Codex no seu computador, cole o link deste repositório e escreva:
>
> **"Siga o README deste repositório e instale esta ferramenta para mim, passo a passo."**
>
> A IA faz a parte técnica e vai te avisar, uma de cada vez, das poucas coisas que só você pode fazer: criar duas contas grátis e preencher 3 linhas num arquivo.

O TrackVendas junta os gastos da Meta Ads com as vendas do checkout e mostra de qual campanha, conjunto e anúncio veio cada venda, com lucro, ROAS e CPA. Também devolve as compras aprovadas para o pixel da Meta (Conversions API). Checkouts: Hotmart, Payt, Vega, Wiapy, MundiPay e XPag.

## Quem faz o quê

| Só a pessoa faz | A IA faz |
| --- | --- |
| Criar a conta no Supabase (banco de dados, grátis) | Instalar Node.js e Git, baixar o projeto |
| Gerar a chave de acesso e colar no arquivo `.env` | Criar o projeto, as tabelas, as funções e o login |
| Escolher o e-mail e a senha do painel | Fechar o cadastro público e preencher o resto do `.env` |
| Criar a conta na Vercel (hospedagem) e confirmar o login | Publicar na internet e conferir |
| Autorizar a Meta e cadastrar o webhook no checkout | Explicar cada tela e diagnosticar problemas |

Tempo total: uns 20 minutos, a maior parte esperando.

---

# Roteiro para a IA

Você está instalando isto para uma pessoa leiga. Siga na ordem e só avance quando a conferência da etapa passar.

## Regras

1. **Chaves e senhas nunca passam pelo chat.** A pessoa cola direto no `.env`. Não peça, não leia o `.env` (nem com `cat`, `type`, `grep` ou busca de arquivos) e não imprima o conteúdo. Para saber se está preenchido, rode o comando da etapa: ele diz só o que falta.
2. **Peça uma coisa por vez**, em português simples, com o link e o nome do botão. Espere a resposta antes do próximo pedido.
3. **Peça autorização** antes de instalar programas no computador, antes de publicar e antes de qualquer coisa que possa custar dinheiro.
4. **Não crie tabelas à mão** nem mude o código para "fazer funcionar". Os comandos abaixo podem ser repetidos à vontade: continuam de onde pararam.
5. Se um comando terminar com `PAROU:`, a mensagem diz o que fazer. Siga o que ela diz.
6. Fale com a pessoa sobre resultado ("seu banco está pronto"), não sobre comandos.

## Etapa 0: mostrar antes de instalar (opcional)

Depois da etapa 1, `npm run demo` abre o painel com dados de mentira em http://localhost:5181. Não precisa de conta. Encerre com `Ctrl+C`.

## Etapa 1: preparar o computador (IA)

Confira com `node --version` (precisa ser 22.18 ou mais novo) e `git --version`. Se faltar algum, peça autorização e instale:

**Windows**

```powershell
winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements
```

**Mac**: Node.js LTS pelo instalador de https://nodejs.org (ou `brew install node`, se a pessoa já tem o Homebrew). Git: `xcode-select --install`; aparece uma janela e a pessoa clica em **Instalar**.

Um programa recém-instalado só aparece num terminal novo. Se o comando não for encontrado, peça para a pessoa fechar e abrir de novo o aplicativo da IA e continue desta etapa.

No Windows, se o PowerShell reclamar que "a execução de scripts foi desabilitada", use `npm.cmd` no lugar de `npm` e `npx.cmd` no lugar de `npx`. Não mude a política de segurança do computador.

Baixe o projeto numa pasta fácil de achar (por exemplo, Documentos), entre nela e instale:

```bash
git clone LINK_DESTE_REPOSITORIO trackvendas
cd trackvendas
npm install
```

Se o GitHub pedir login ou disser que o repositório não existe, o link é privado: a pessoa precisa entrar na conta do GitHub que foi convidada e aceitar o convite.

**Conferência:** `npm test` termina sem falhas.

## Etapa 2: conta no Supabase (pessoa)

O Supabase guarda os dados. O plano grátis serve para começar. Peça para a pessoa:

1. Abrir https://supabase.com/dashboard e criar a conta (dá para entrar com o GitHub ou com e-mail).
2. Se aparecer a criação de uma organização, escolher o plano **Free** e confirmar. **Não precisa criar projeto**: o instalador cria.
3. Abrir https://supabase.com/dashboard/account/tokens, clicar em **Generate new token**, dar o nome `trackvendas`, deixar com acesso completo à conta, gerar e **copiar**. A chave começa com `sbp_` e só aparece uma vez.

## Etapa 3: preencher o arquivo `.env` (pessoa)

Rode:

```bash
npm run instalar
```

Na primeira vez ele cria o arquivo `.env`, abre no editor de texto e para. Peça para a pessoa preencher só as 3 primeiras linhas, sem espaços nem aspas, salvar e fechar:

| Linha | O que colocar |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN=` | a chave `sbp_` copiada na etapa 2 |
| `PAINEL_EMAIL=` | o e-mail que ela vai usar para entrar no painel |
| `PAINEL_SENHA=` | uma senha nova, com 8 caracteres ou mais |

Avise: "não cole nada disso aqui no chat; me diga só *salvei*".

Essa chave dá acesso à conta toda do Supabase. Ela fica só neste computador e é usada para instalar e atualizar. Quem preferir pode apagá-la do Supabase depois e gerar outra quando for atualizar.

## Etapa 4: instalar (IA)

```bash
npm run instalar
```

Leva de 4 a 8 minutos. Use um limite de tempo de 10 minutos. O comando cria o projeto `trackvendas` no Supabase (região São Paulo), fecha o cadastro público, cria o login, cria as tabelas, publica as funções, liga a sincronização automática, completa o `.env` e apaga a senha do arquivo.

Se ele parar pedindo uma escolha:

| Mensagem | O que fazer |
| --- | --- |
| mais de uma organização | pergunte à pessoa qual usar e rode o comando sugerido |
| "pode ser cobrado" | a conta é paga. Só use `--aceito-custo` se a pessoa aceitar |
| "já existe um projeto" | pergunte se é uma instalação anterior desta ferramenta |
| limite de 2 projetos | o plano grátis permite 2 ativos. A pessoa pausa um que não usa |

**Conferência:** `npm run diagnostico` não mostra nenhuma linha `FALHA`.

## Etapa 5: abrir no computador (IA e pessoa)

```bash
npm run dev
```

Deixe rodando em segundo plano e peça para a pessoa abrir http://localhost:5174 e entrar com o e-mail e a senha da etapa 3.

O painel já funciona assim, e os dados ficam no banco dela, não no computador. Para abrir de novo outro dia, é o mesmo comando.

## Etapa 6: publicar na internet

**É obrigatório para rastrear visitas.** O código que vai na página de vendas carrega um arquivo do painel, e `localhost` só existe no computador da pessoa. Os webhooks de venda e a sincronização da Meta funcionam mesmo sem publicar, porque rodam no Supabase.

1. **Pessoa:** criar a conta em https://vercel.com/signup. Não precisa de GitHub nem de cartão. Aviso honesto para dar a ela: o plano grátis da Vercel (Hobby) é para uso pessoal, não comercial. Para uso comercial, a regra da Vercel é o plano Pro, que é pago.
2. **IA:** com a autorização da pessoa, rode `npm run publicar` (limite de 10 minutos).
3. **Pessoa:** na primeira vez aparece um link da Vercel. Ela abre, entra na conta e confirma. Se o seu terminal não mostrar o link ou travar, peça para ela rodar `npx vercel@latest login` num terminal próprio, dentro da pasta, e depois repita o passo 2.

Se o nome já existir na conta dela, o comando explica como escolher outro (`npm run publicar -- --nome outro-nome`).

**Conferência:** `npm run diagnostico` mostra o site como `ok`. Entregue o endereço `https://….vercel.app` e peça para ela salvar nos favoritos. O login é o mesmo.

## Etapa 7: criar o dashboard (pessoa, com a sua ajuda)

Use o painel **publicado**. No primeiro acesso abre a **Configuração guiada**, com quatro passos: nome da operação, Meta Ads, plataforma de vendas e rastreamento (domínio da página e do checkout, sem `https://`). Quem ainda não tem o token da Meta clica em **Configurar Meta depois**.

### 7.1 Conectar a Meta Ads

O caminho mais simples é um token. Os nomes dos menus da Meta mudam de vez em quando; guie pela função de cada tela.

1. Em https://developers.facebook.com/apps, **Criar aplicativo**, ligado ao portfólio empresarial (Business Manager) da pessoa e com o caso de uso de API de Marketing (anúncios). É só para uso próprio.
2. Em https://business.facebook.com/settings, **Usuários → Usuários do sistema → Adicionar**. Em **Atribuir ativos**, dar a ele o aplicativo e as contas de anúncios, com permissão para gerenciar campanhas.
3. No mesmo usuário, **Gerar token**, escolher o aplicativo e marcar `ads_read` e `ads_management`. Copiar.
4. No painel: **Integrações → Cadastrar perfil por token**, colar e salvar. Depois **Atualizar contas**, marcar as contas e, em **Meta Ads**, clicar em **Sincronizar**.

O token é colado pela pessoa direto no painel, nunca no chat. Daí em diante a sincronização é automática, a cada 15 minutos.

**Conferência:** a tela **Meta Ads** mostra as campanhas com o mesmo gasto do Gerenciador de Anúncios.

### 7.2 Conectar o checkout

Em **Integrações**, no cartão da plataforma, clique em **Copiar endpoint** e em **Configurar**. O endereço copiado é cadastrado pela pessoa na plataforma:

| Plataforma | Onde colar e o que mais preencher |
| --- | --- |
| Hotmart | **Ferramentas → Webhook (API e notificações)**, versão **2.0.0**. Da aba **Autenticação**, copiar o HOTTOK e colar no painel |
| Wiapy | no painel, **Gerar** o token e salvar; na Wiapy, colar a URL do webhook e o token no campo de autorização |
| Payt, Vega | na área de webhook ou postback, colar só a URL |
| MundiPay | **Integrações → Webhooks → Webhook genérico**, colar só a URL |
| XPag | em **Configurar**, escolher o link e copiar a URL; na XPag, criar o webhook com ela e colar no painel o segredo de assinatura que a XPag mostra |

Marque os eventos de compra aprovada, reembolso e chargeback.

**Conferência:** enviar um teste pela plataforma (ou esperar a próxima venda) e ver a entrada em **Eventos**. Na XPag, o botão de teste do painel pode importar a última venda real.

### 7.3 Instalar o rastreador

1. No menu **UTMs**, no bloco **Script de rastreamento**, copiar o código e colar em todas as páginas de venda, antes de `</body>` (em construtores: "Código personalizado", no rodapé).
2. No bloco **Parâmetros para Meta Ads**, copiar e colar em cada anúncio, no campo **Parâmetros de URL**.
3. Em **Integrações → Domínios**, conferir o domínio da página e o do checkout. Sem isso, o código não marca os links.

**Conferência:** em **Testar rastreamento**, colocar o endereço da página e clicar em **Abrir em modo teste**. Aparece um quadro na própria página dizendo se está tudo certo.

### 7.4 Enviar as compras para o pixel (opcional)

**Integrações → Configurar Pixel**: Pixel ID e **Token da Conversions API**, gerado no Gerenciador de Eventos da Meta, em **Configurações** do pixel → **API de Conversões** → **Gerar token de acesso**. Só envia compra aprovada.

Se a página ou o checkout já enviam a compra para o mesmo pixel, a Meta pode contar em dobro. Deixe só um enviando o evento de compra.

### 7.5 Perguntar os números para a IA (opcional)

**Integrações → Claude Code / MCP** gera um token e mostra o comando para ligar o painel ao Claude Code. A pessoa roda o comando no terminal dela, para o token não passar pelo chat.

## Atualizar

Quando sair uma versão nova, a IA roda, nesta ordem:

```bash
git pull
npm install
npm run instalar
npm run publicar
npm run diagnostico
```

Os dados são preservados. Se a chave `sbp_` tiver vencido ou sido apagada, a pessoa gera outra (etapa 2) e troca no `.env`.

## Problemas comuns

| O que acontece | O que fazer |
| --- | --- |
| Não sei por onde começar | `npm run diagnostico`: diz o que está bom, o que falhou e o comando que resolve |
| Esqueci a senha do painel | preencher `PAINEL_SENHA` no `.env` com a nova e rodar `npm run instalar` |
| O painel parou de abrir depois de um tempo sem uso | o Supabase grátis pausa projetos parados por cerca de 7 dias. Abrir https://supabase.com/dashboard, entrar no projeto e clicar em **Resume project**. Dá para reativar por até 90 dias |
| "recusou o SUPABASE_ACCESS_TOKEN" | gerar outra chave (etapa 2) e trocar no `.env` |
| "sem resposta de…" | a internet caiu. Rodar o mesmo comando de novo |
| Porta 5174 ou 5181 em uso | já há um painel aberto em outro terminal. Use esse ou feche-o |
| `npm` não encontrado logo após instalar o Node | fechar e abrir de novo o aplicativo da IA |
| As funções não foram publicadas | rodar `npm run instalar` de novo. Não precisa de Docker |
| O webhook volta "não autorizado" | o token ou segredo do painel não é o mesmo da plataforma. Refazer o passo 7.2 |
| A venda aparece sem campanha | o anúncio está sem os parâmetros de UTM, a página está sem o código ou o domínio do checkout não foi cadastrado (passo 7.3) |
| A Meta parou de sincronizar | o token venceu ou perdeu acesso. **Integrações → Renovar com token de acesso** |
| O lucro parece errado | conferir a taxa de imposto da Meta em **Resumo** e se há venda em outra moeda aguardando conversão |
| Troquei de computador | baixar o projeto, preencher as 3 linhas do `.env` com o mesmo e-mail e rodar `npm run instalar -- --projeto CODIGO`. O código são as 20 letras do endereço do projeto no Supabase |

## Segurança

- O `.env` nunca vai para o GitHub nem para a Vercel. Não envie esse arquivo a ninguém, nem por print.
- O cadastro público fica fechado: só entra quem tem o login criado aqui.
- **O endereço do webhook vale como uma senha.** Payt, Vega e MundiPay não assinam os envios: quem tiver o endereço consegue mandar venda falsa. Não publique nem mande em print.
- Os tokens da Meta e dos checkouts ficam guardados no cofre do Supabase e não voltam para o navegador.
- Só o primeiro usuário do projeto é dono do painel. Outros não conseguem criar dashboards.
- Visitas e webhooks brutos, que podem ter dados de compradores, são apagados depois de 30 dias. As vendas continuam no painel. A pessoa é responsável por informar o uso de rastreamento na política de privacidade do site dela.

## Para quem for mexer no código

- `src/` é o painel; `public/tracker.js` é o rastreador; `supabase/functions/` são as funções (webhooks, sincronização, envio ao pixel, MCP); `supabase/migrations/` é o banco.
- `npm test` roda tudo com um Postgres em memória, inclusive a instalação: não precisa de conta nem de Docker. `npm run lint` e `npm run build` completam a conferência.
- As funções têm `verify_jwt = false` de propósito: cada uma confere login, token ou assinatura no próprio código.
- Conectar a Meta pelo botão do Facebook, no lugar do token, exige um aplicativo com Login do Facebook. Preencha `META_APP_ID` e `META_APP_SECRET` no `.env`, rode `npm run instalar` e cadastre no aplicativo a URL de retorno `https://CODIGO.supabase.co/functions/v1/meta-oauth-callback`.

## Licença

Uso liberado para quem comprou, nos próprios negócios. Proibido revender ou redistribuir. Veja [LICENSE.md](LICENSE.md).
