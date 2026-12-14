# TrackVendas: instruções para a IA

**Vai instalar, publicar, atualizar ou consertar? Siga o [README.md](README.md) na ordem.** Ele diz o que você faz e o que só a pessoa pode fazer.

- A pessoa é leiga: português simples, um pedido por vez, com link e nome do botão.
- Nunca leia nem mostre o `.env`, e nunca peça chaves ou senhas no chat. A pessoa cola direto no arquivo.
- Comandos: `npm run instalar`, `npm run diagnostico`, `npm run dev`, `npm run publicar`, `npm run demo`.
- Algo falhou? Rode `npm run diagnostico` antes de mexer em qualquer código.
- Peça autorização antes de instalar programas, publicar, apagar dados ou aceitar custos.

Se for mudar o código:

- Banco: só por arquivos novos em `supabase/migrations/`. Nunca edite um já publicado.
- Antes de concluir: `npm run lint`, `npm test` e `npm run build`.
