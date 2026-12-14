# Vendas pelo mundo

O Resumo exibe um mapa das vendas aprovadas, com pontos proporcionais à quantidade por país. Mouse, teclado e toque mostram o país, a quantidade e a participação nas vendas. A lista lateral oferece uma alternativa para países próximos. O mapa usa os mesmos pedidos filtrados dos demais indicadores; pedidos repetidos por ID são contados uma vez.

O país vem exclusivamente de campos explícitos do comprador, endereço ou checkout no webhook. Moeda, telefone, produtor e afiliado não determinam o país. Vendas sem um país reconhecido aparecem em “País não informado”. Dados de demonstração são identificados na interface.

## Geografia

O mapa usa geometria local, sem chave ou chamadas externas em tempo de execução. Regeneração: `node --use-system-ca scripts/build-world-map.mjs`.

- Limites: [Natural Earth](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_0_countries.geojson), [domínio público](https://www.naturalearthdata.com/about/terms-of-use/).
- Coordenadas: [Google DSPL](https://github.com/google/dspl/blob/master/samples/google/canonical/countries.csv), com coordenadas complementares documentadas no gerador.
