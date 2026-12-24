# Auditoria técnica inicial — VÉRIX
Data: 2026-12-24
Branch: audit/cleanup-2026-12-24
Âmbito: inspeção estática do repositório, fluxo de build e dependências declaradas. Não é uma certificação funcional nem substitui testes em browser, WebView2 e ambiente Supabase.

## 1. Resumo executivo

O repositório apresenta sinais materiais de dívida técnica no cliente web, sobretudo no monólito `verix-app.html` e na cascata CSS. O principal risco de uma limpeza agressiva é remover código que parece antigo, mas continua a ser necessário por ordem de execução, compatibilidade, seletores JavaScript, publicação ou integrações externas.

A auditoria foi isolada numa branch. Não foram removidos ficheiros, funções, tabelas, migrações ou endpoints nesta fase porque a inspeção estática ainda não demonstra, com segurança suficiente, que algum desses componentes está sem consumidores em produção.

## 2. Medições observadas no código-fonte

| Indicador | Medição |
|---|---:|
| `verix-app.html` | 1.333.021 caracteres |
| Linhas de `verix-app.html` | 20.639 |
| Blocos `<style>` no HTML | 58 |
| Blocos `<script>` no HTML | 44 |
| Conteúdo CSS inline | 685.641 caracteres |
| Conteúdo JavaScript inline | 614.404 caracteres |
| Ocorrências de `!important` no HTML | 9.518 |
| `verix-depth-ui.css` | 97.327 caracteres |
| `verix-mobile.css` | 26.777 caracteres |
| `verix-mobile-final.css` | 26.692 caracteres |
| `verix-mobile.js` | 4.021 caracteres |

Nota: estas medições são da árvore da branch e podem diferir do artefacto final. O construtor injeta `verix-depth-ui.css` e `verix-mobile-final.css` no HTML antes da publicação. Portanto, o HTML de produção fica maior do que o ficheiro-fonte principal.

## 3. Arquitetura e componentes que devem ser preservados

O mapa de arquitetura do próprio projeto identifica os seguintes componentes como operacionais:

- Entrada: `index.html`.
- Aplicação principal: `verix-app.html`.
- Compatibilidade de entrada móvel: `verix-mobile.html`.
- Adaptador móvel: `verix-mobile.js` e `verix-mobile.css`.
- CSS visual injetado no build: `verix-depth-ui.css` e `verix-mobile-final.css`.
- Administração: `admin_v2.html`, `admin.webmanifest`, `sw.js`, `assets/admin-icon.svg` e `AI-ACCESS-POLICY.md`.
- Gate de build e autorização: `verix-gate-v1`.
- Relay ASF: `asf-proxy-v1`.
- Telemetria: `telemetry-v2`.
- Administração/estatísticas: `admin-auth-v2`, `stats-v2`, `hourly-history-v2`, `admin-telemetry-v3`.
- Host portátil Windows: `windows/VerixPortable/`.
- Migrações: `supabase/migrations/`.

Estes componentes estão referenciados na documentação de arquitetura e/ou no processo de build. Não devem ser classificados como mortos sem análise dos consumidores e validação de produção.

## 4. Problemas técnicos encontrados

### P1 — Monólito e patches de JavaScript acumulados

O HTML contém 44 blocos de script. O maior bloco anónimo tem aproximadamente 431.690 caracteres. Existem muitos identificadores versionados (por exemplo, famílias `v112`, `v140`, `v193`, `v195`) que sugerem evolução por patches sucessivos.

Risco: ordem de execução e dependências implícitas entre blocos. Um script aparentemente antigo pode instalar handlers, corrigir um estado ou substituir uma função definida antes.

Ação recomendada: criar um grafo de dependências dos scripts, identificar símbolos globais, listeners, timers, chamadas por string, atributos `onclick` e referências indiretas. Só depois consolidar em módulos por domínio funcional.

### P2 — Cascata CSS excessivamente complexa

O HTML contém 9.518 ocorrências de `!important`. Os três ficheiros CSS externos totalizam cerca de 150,8 KB e o construtor injeta dois deles no HTML final. A folha `verix-depth-ui.css` contém 1.409 ocorrências de `!important`; as folhas mobile e mobile-final contêm 508 e 496.

A contagem de seletores repetidos confirma sobreposição, mas não prova redundância: a ordem da cascata e as media queries podem alterar o resultado. A remoção mecânica de regras repetidas não é segura.

Ação recomendada: capturar estilos computados e screenshots de referência por ecrã/estado; agrupar CSS por componente; resolver conflitos com especificidade normal; consolidar apenas após comparação visual e funcional.

### P3 — Pipeline de build é parte da aplicação

`tools/build-secure-release.mjs` não é um mero empacotador. Atualiza BUILD_ID e cache, substitui o bootstrap mobile, injeta CSS, obfusca scripts e valida runtimes. O workflow de publicação exige marcadores e valida estrutura HTML.

Risco: alterar ou remover um bloco sem atualizar o construtor pode produzir uma build que compila, mas não inicia corretamente, ou uma build que não é autorizada pelo Gate.

Ação recomendada: manter testes de invariantes para Gate, telemetria, arranque, navegação mobile, CSS injetado e manifesto administrativo.

### P4 — Dependências de backend e migrações

As funções Supabase e as migrações representam contratos persistentes. A documentação refere expressamente que as tabelas/funções antigas ficam congeladas até existir migração de retirada explícita.

Risco: apagar uma migração histórica não reduz a aplicação publicada e pode destruir a capacidade de reconstruir ou auditar o esquema. Apagar uma função sem verificar cron jobs, RPCs, clientes externos e deployments também pode interromper serviços.

Ação recomendada: inventariar chamadas HTTP, RPCs, triggers, cron jobs, grants, políticas RLS, tabelas, views e consumidores externos antes de qualquer desativação.

## 5. Componentes que não devem ser apagados por aparência

- `supabase/migrations/`: histórico imutável de evolução do esquema; não é código entregue ao browser.
- `backups/`: preservar até confirmar que existe cópia íntegra e recuperável noutro local. A sua remoção não reduz o bundle de produção.
- `verix-mobile.html`: a entrada principal encaminha dispositivos móveis para este URL; o ficheiro redireciona para a aplicação com parâmetro mobile.
- `verix-mobile-final.css` e `verix-depth-ui.css`: são lidos e injetados pelo construtor, mesmo não sendo referenciados por uma tag link no HTML-fonte.
- `verix-presence-v1.mjs`: não classificar como morto sem rastrear o endpoint Admin/PWA e o seu consumidor.
- `admin_v2.html`, manifest, service worker, ícone e política: necessários ao bundle administrativo segundo as verificações de build.

## 6. Plano de limpeza seguro

### Fase A — Baseline e inventário
1. Guardar o commit de referência e o artefacto de produção.
2. Extrair inventário de IDs HTML, funções globais, listeners, timers, selectors, classes e atributos inline.
3. Mapear chamadas entre cliente, Edge Functions, RPCs, tabelas, triggers e cron jobs.
4. Capturar screenshots e testes de comportamento dos módulos.

### Fase B — Dead code comprovado
1. Identificar ficheiros não incluídos no build, sem referências e sem consumers externos.
2. Identificar funções e listeners sem referências estáticas ou dinâmicas.
3. Confirmar por telemetria e testes que não são acionados em runtime.
4. Remover em lotes pequenos, com um commit por domínio e rollback simples.

### Fase C — Refatoração estrutural
1. Separar módulos de consulta ASF, IMT, cinemómetro, legislação, histórico, configurações e telemetria.
2. Remover patches substituídos, mantendo uma única implementação por funcionalidade.
3. Consolidar CSS por componente e breakpoint.
4. Reduzir o uso de `!important` apenas quando a cascata equivalente estiver provada.

### Fase D — Validação e publicação
1. Build limpo com Node 22 e dependências bloqueadas pelo lockfile.
2. Verificação de sintaxe de todos os scripts.
3. Testes unitários e de integração das Edge Functions.
4. Testes de browser desktop, mobile e WebView2.
5. Testes reais de Gate, ASF, IMT, telemetria e Admin.
6. Comparação visual e funcional com baseline.
7. Deploy apenas depois de todos os checks passarem.

## 7. Critérios de aceitação

- Nenhum módulo operacional perde comportamento.
- Nenhum endpoint, RPC, tabela, trigger ou cron é removido sem prova de ausência de consumidores.
- O build e os testes passam.
- A versão mobile, desktop e Windows continuam funcionais.
- Redução de tamanho medida antes/depois no artefacto final, não estimada pela contagem de linhas.
- Cada remoção tem justificação, evidência, teste e commit reversível.

## 8. Limitações desta fase

Esta é uma auditoria estática profunda dos principais ficheiros, arquitetura declarada, build e inventário do repositório. Não foram executados testes de browser, WebView2, chamadas reais ASF/IMT, análise de cobertura dinâmica, consulta aos logs Supabase, nem inspeção de cron jobs e consumidores externos. Por esse motivo, não há base técnica para declarar uma lista de funções ou endpoints de produção como seguramente elimináveis.

## Conclusão

Há margem real para reduzir complexidade, sobretudo no monólito JavaScript e na cascata CSS. O maior ganho sustentável deverá vir de consolidar implementações e remover patches efetivamente substituídos, não de apagar ficheiros históricos ou cortar código por tamanho. A limpeza destrutiva deve começar apenas depois de existir um mapa de dependências e uma baseline funcional.


---

## 9. Adenda — Fase 2 de limpeza (2026-12-24)

### 9.1 Código de presença cliente sem consumidor

A primeira fase manteve `verix-presence-v1.mjs` por prudência. O rastreio subsequente confirmou que o módulo não é carregado por `verix-app.html`, `admin_v2.html`, `index.html`, `verix-mobile.html`, pelo host Windows, pelo construtor de produção ou pelas funções Edge inspecionadas. O teste de integridade existente também exige que o HTML administrativo não volte a referenciar o antigo recurso de presença.

O proxy `verix-admin-pwa` anunciava `verix-presence-v1.js`, mas o construtor não produzia esse ficheiro, nem havia um consumidor atual no painel. Foi removido o módulo isolado de 14.333 caracteres, retirada a rota órfã e removidas as dependências npm `@supabase/supabase-js` e `esbuild`, que deixaram de ter consumidor no código de build.

**Não foram removidos** os mecanismos de telemetria, a presença inferida por `last_seen`, as tabelas `verix2_*`, as migrações ou funções administrativas. São componentes distintos e não foram considerados código morto.

### 9.2 Recursos inválidos no proxy da PWA Admin

A allowlist do proxy continha sete recursos que não eram gerados pelo build: o módulo antigo de presença e seis imagens que não existem em `assets/` e não constam do manifesto final. A lista foi reduzida aos cinco recursos efetivamente publicados: `index.html`, `manifest.webmanifest`, `sw.js`, `AI-ACCESS-POLICY.md` e `assets/admin-icon.svg`.

Foi também corrigida a resolução upstream. O HTML e o manifesto vivem em `dist/admin/`; a política e o ícone são publicados na raiz de `dist/`. O proxy passa agora a mapear explicitamente esses dois caminhos para o diretório pai, em vez de procurar ficheiros inexistentes dentro de `/admin/`.

Foi adicionado `tools/verify-admin-pwa-assets.mjs`, que verifica a allowlist, deteta entradas malformadas ou repetidas, impede caminhos fora de `dist/` e confirma a existência de cada ficheiro de destino. A verificação foi ligada aos workflows de build/publicação e o type-check da Edge Function PWA foi incluído nos testes administrativos.

### 9.3 Efeito mensurável e limites

- Código-fonte removido do repositório: `verix-presence-v1.mjs` (14.333 caracteres).
- Dependências diretas removidas: `@supabase/supabase-js` e `esbuild`; permanece `javascript-obfuscator`, usado pelo construtor.
- Rotas da PWA Admin: allowlist reduzida de 12 para 5 rotas válidas.
- O módulo eliminado não fazia parte de `dist/`; por isso, esta remoção reduz código e dependências do repositório, mas não permite afirmar uma redução equivalente do HTML/JavaScript descarregado pelos utilizadores.
- A validação estática e a nova verificação de artefactos estão preparadas. A confirmação final depende de os workflows de CI passarem. Não foram efetuados testes de browser, chamadas reais ao Supabase, deploy da Edge Function, publicação GitHub Pages ou teste operacional ASF/IMT nesta fase.

### 9.4 Componentes ainda não removidos

O monólito `verix-app.html`, os blocos CSS, as migrações e as funções de backend foram mantidos. A ausência de referências estáticas não basta para provar que handlers globais, listeners, chamadas dinâmicas, RPCs, cron jobs ou consumidores externos estão inativos. A sua remoção exige cobertura de runtime e validação funcional por domínio.

## 10. Adenda — análise de segurança e runtime (2026-12-24)

### 10.1 Exposição do repositório — prioridade crítica

A API do GitHub confirmou que o repositório de código-fonte está com visibilidade `public`. A própria `SECURITY.md` declara que a arquitetura final deve manter a origem privada e publicar apenas o artefacto `dist/` obfuscado num repositório público separado. O `package.json` também descreve o projeto como devendo permanecer privado.

Enquanto a origem estiver pública, qualquer pessoa pode consultar e copiar o HTML original, incluindo a aplicação principal e a consola Admin. A obfuscação do artefacto não protege o código-fonte que já está publicamente disponível.

**Classificação: P1 — decisão arquitetural e de publicação por resolver.** Não foi alterada a visibilidade do repositório nem a configuração de Pages, porque isso pode interromper a distribuição atual. A solução pretendida é separar a origem privada do destino público de publicação, testar a pipeline no destino e só depois fechar a origem. A simples mudança de visibilidade, sem migração, não é uma correção segura: segundo a documentação do GitHub, em contas GitHub Free a passagem de um repositório com Pages para privado despublica automaticamente o site; os forks públicos existentes também não se tornam privados. A disponibilidade de Pages em repositórios privados depende do plano, que não foi confirmado nesta auditoria.

### 10.2 Limite efetivo do corpo HTTP no relay ASF

A revisão do `asf-proxy-v1` encontrou uma leitura do pedido através de `req.clone().text()` antes da validação de `Content-Length`, seguida de uma segunda leitura com `req.json()`. O limite declarado de 16 KB não protegia, portanto, a primeira leitura e o corpo era processado duas vezes.

Foi introduzido `request_body.ts` para ler o stream uma única vez, rejeitar antecipadamente um `Content-Length` acima do limite e impor o mesmo limite aos bytes realmente recebidos, mesmo quando o cabeçalho falta ou não é fiável. O parser aceita apenas um objeto JSON UTF-8 válido. As respostas mantêm a distinção 413 (corpo demasiado grande) e 400 (JSON inválido); a validação do token assinado e os controlos de matrícula/data foram preservados.

Foi acrescentado `request_body_test.ts` com quatro cenários: objeto válido, rejeição antecipada por `Content-Length`, excesso real no stream sem cabeçalho e JSON inválido/não-objeto. O workflow `asf-pacing-validation.yml` executa agora o type-check dos três ficheiros e os testes do parser.

Estado observado no CI para a revisão de código `cb4f777c32771d910b4e92ea0a2531ed8b5b7bc1`:
- `ASF No-Queue Validation` — run `51563334003`: sucesso, incluindo type-check, parser limitado e testes ASF.
- `VÉRIX Security Audit` — run `51563334047`: sucesso, incluindo build segura, mapa de recursos PWA, estrutura HTML, marcadores de segurança, contrato de headers ASF, permissões RPC e `npm audit --audit-level=high` sem vulnerabilidades de severidade alta reportadas.
- `Admin telemetry v3 tests` — run `51563334012`: sucesso, incluindo type-check e testes de autenticação/CORS/resposta e categorias de telemetria.
- `Telemetry Integrity` — run `51563334067`: sucesso, incluindo type-check, testes unitários e contrato de integridade.

Os quatro workflows foram concluídos com sucesso no mesmo head SHA. Isto valida os testes automatizados executados, não substitui testes end-to-end reais do browser/Windows/ASF/IMT.

### 10.3 Observações sobre o runtime JavaScript

A extração estática de scripts identificou 44 blocos, dos quais 43 inline; o maior bloco anónimo tem aproximadamente 431,7 mil caracteres. Foram detetadas redefinições sucessivas de propriedades globais como `abrirModulo`, `filtrarLegislacao`, `VERIXSettings` e `mostrarMenuPrincipal`, além de funções de Cinemómetro.

Uma leitura lexical adicional dos 44 blocos encontrou 252 declarações de função (249 nomes distintos) e 73 atribuições a `window.*`, distribuídas por 41 nomes globais. **16 nomes globais recebem atribuições em mais do que um bloco/posição**; exemplos: `abrirModulo` (6 atribuições), `filtrarLegislacao` (3), `cinAtualizarLimite` (4), `cinMontarTexto` (4), `cinClassificarExcesso` (4), `cinCodigoOperacional` (4) e `VERIXSettings` (3). O maior bloco anónimo tem ~431,9 mil caracteres, 133 declarações de função, 12 escritas `window.*`, 3 listeners e 20 timers.

A heurística lexical não encontrou funções declaradas cujo nome aparecesse apenas uma vez no HTML, mas isso não prova que todas sejam chamadas em runtime: referências podem ocorrer em comentários, strings, callbacks, atributos HTML, registos de eventos ou chamadas dinâmicas. É um mapa de investigação, não um algoritmo de remoção automática.

Estas redefinições são evidência de acoplamento e de patches sobrepostos, mas não prova de código morto. Algumas implementações são substituídas por blocos posteriores, outras podem continuar a fornecer helpers ou efeitos laterais usados pela implementação final. A consolidação exige rastreio de chamadas e eventos, cobertura funcional e comparação de comportamento. Não foram removidos blocos do monólito nesta fase.

### 10.4 Observações sobre dependências e reprodutibilidade

O workflow de segurança instalou 122 pacotes transitivos e `npm audit --audit-level=high` reportou zero vulnerabilidades na execução consultada. O projeto não contém `package-lock.json` na árvore revista; por isso, `npm install` não garante que futuras execuções usem exatamente a mesma árvore transitiva.

A dependência direta `javascript-obfuscator` está fixada em `5.9.0`, mas os transitivos são resolvidos durante a instalação. Deve ser criada e revista uma lockfile compatível com Node 22 e os workflows devem passar para `npm ci`, depois de validar o build seguro. Não foi criada uma lockfile nesta fase.

### 10.5 Âmbito da análise de segredos

Foi efetuada uma pesquisa estática por padrões de alta confiança (chaves de serviço, tokens conhecidos, blocos de chave privada, credenciais inline de proxy e formatos comuns de segredos) em ficheiros de aplicação, Admin, funções Edge, host Windows, workflows, documentação e configuração selecionados. Não foram encontrados padrões de segredo de alta confiança nos ficheiros examinados.

Isto não certifica o histórico Git nem todos os ficheiros/migrações, e não invalida a exposição do código-fonte público. A revisão de histórico, rotação de credenciais e validação de secrets no projeto Supabase/GitHub não foram realizadas.

## 11. Estado consolidado e ações pendentes

### Concluído nesta branch
- Remoção do módulo cliente de presença legado sem consumidor demonstrado no build atual.
- Remoção de dependências npm diretas sem utilização na origem/build revistos.
- Correção das rotas e destinos do proxy da PWA Admin, com validação do artefacto.
- Alinhamento do inventário local de Edge Functions com as pastas/configuração versionadas.
- Correção da auditoria CI para validar markers no código-fonte e IDs estáveis/build ID no artefacto ofuscado.
- Parser de corpo HTTP ASF de leitura única com limite efetivo de 16 KB e testes automatizados.

### Em curso / ainda não certificado
- Execuções CI da revisão mais recente, após a inclusão do parser ASF.
- Separação da origem privada e do destino público de publicação.
- Lockfile e instalação determinística com `npm ci`.
- Mapa de chamadas entre cliente, RPCs, tabelas, funções SQL, triggers e cron jobs.
- Refatoração do monólito JavaScript e consolidação CSS com baseline visual/funcional.
- Testes de browser desktop/mobile, WebView2 e chamadas operacionais ASF/IMT.
- Inspeção de configurações e dados ativos no projeto Supabase, incluindo cron jobs, RLS/grants e deployments atuais.

**Não houve merge, deploy de Edge Functions, publicação de Pages nem alteração de recursos em produção.** Esta auditoria melhora o código e a validação na branch; não é uma certificação operacional da versão em serviço.


## 12. Referências técnicas consultadas

- OWASP API Security Top 10 — API4:2023, recomenda limites máximos para payloads/parâmetros, rate limiting, timeouts e validação no servidor: https://api-security.owasp.org/editions/2023/pt-pt/0xa4-unrestricted-resource-consumption/
- OWASP Web Security Testing Guide — API Rate Limiting and Resource Consumption: https://wstg.owasp.org/latest/16-API_Testing/06-Rate_Limiting_and_Resource_Consumption/
- npm CLI — `npm ci`: exige uma lockfile, falha se a lockfile não corresponder ao `package.json` e não altera as lockfiles durante a instalação: https://docs.npmjs.com/cli/v11/commands/npm-ci/
- GitHub Docs — disponibilidade do GitHub Pages em repositórios públicos/privados e publicação pública do site: https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages
- GitHub Docs — consequências da alteração de visibilidade do repositório: https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility

### 10.6 Limitação de abuso no relay ASF — decisão de produto pendente

O Gate aplica um limite de emissão de 60 tokens por IP em 60 segundos, usando a RPC de rate-limit quando disponível e um fallback por instância quando a base de dados está indisponível. O token emitido é válido durante 15 minutos. O endpoint `asf-proxy-v1` valida assinatura, origem, build e instalação, mas não consome um limite de consultas por token/instalação nem um limite próprio por IP.

A aplicação cliente contém comentários explícitos de que não deve impor uma quota artificial do VÉRIX por minuto, que permite consultas ASF em paralelo e que respeita respostas HTTP 429 da ASF sem contorná-las automaticamente. Assim, a ausência de quota no relay é compatível com a política operacional documentada no cliente, não devendo ser corrigida com um valor arbitrário nesta limpeza.

**Classificação: risco de abuso/consumo, com trade-off operacional conhecido.** A emissão limitada de tokens não equivale a limitar as consultas feitas com um token válido. Uma eventual quota server-side deve ser decidida separadamente, com valor, janela, chave (instalação/IP), comportamento em falha da base de dados e mensagem 429 definidos. Esta PR não adiciona fila global nem quota nova.

### 10.7 Inventário real das Edge Functions implantadas

A consulta ao projeto Supabase ativo (`onilkakbgpklxvxuxmks`) encontrou **17 funções implantadas/ativas**:
- 8 funções com pasta e configuração no repositório.
- 9 funções de diagnóstico sem pasta correspondente no Git:
  - `runtime-proxy-pool-probe` v5
  - `asf-egress-scope-probe-20261028` v6
  - `runtime-proxy-probe` v5
  - `tmp-egress-probe-9f4a7` v9
  - `asf-error-probe-13c9a` v5
  - `asf-ab-test-7d3c9` v8
  - `asf-url-encoding-ab-20261028` v7
  - `runtime-asf-proxy-single-probe` v11
  - `runtime-httpclient-probe` v6

As nove têm `verify_jwt=true`; o código implantado devolve HTTP 410 com `diagnostic_retired` e a mensagem de que o endpoint foi aposentado. Os nove ficheiros não contêm chamadas `fetch` nem fazem pedidos externos. Não foram observadas invocações dessas rotas nos logs consultados para as últimas 24 horas.

**Conclusão:** são deployments residuais já aposentados, não módulos ativos do código-fonte. Permanecem implantados e não foram apagados. A sua remoção deverá ser uma operação de manutenção separada, depois de confirmar que não existem clientes ou workflows externos a depender da resposta 410.

O validador `tools/verify-edge-function-config.mjs` valida deliberadamente apenas as pastas e configurações versionadas; o comentário foi corrigido para deixar claro que não inventaria o estado remoto do Supabase.

### 10.8 Divergência entre código-fonte e Edge Functions ativas

Foi feita comparação do conteúdo implantado com o código de `main` (antes das alterações desta PR). Foram detetadas divergências em três das oito funções:
- `verix-gate-v1`: a versão implantada usa exclusivamente `SUPABASE_SERVICE_ROLE_KEY` ao chamar `verix2_is_build_authorized`; o código-fonte antigo tentava usar `SUPABASE_ANON_KEY`/`SUPABASE_PUBLISHABLE_KEY` primeiro. A base de dados já restringe a execução desta RPC a `service_role`. O código da branch foi alinhado com o contrato implantado.
- `admin-auth-v2`: a versão implantada usa um timeout curto de 2 segundos e fallback local restrito a 5 tentativas por 5 minutos quando a base de dados está indisponível. O código-fonte antigo continha retries com esperas de 1/2/4 segundos, timeout de 8 segundos e dois mecanismos locais de fallback. A origem foi alinhada com a versão implantada, removendo a duplicação e preservando o fallback mais restritivo.
- `telemetry-v2`: a versão implantada incluía categorias de erro e canonicalização mais completas do que o ficheiro `error_category.ts` versionado. A lista e normalização foram alinhadas inicialmente com a versão implantada; a revisão de segurança seguinte removeu a aceitação genérica de qualquer texto com prefixos como `timeout_` ou `relay_`, mantendo uma allowlist explícita e buckets limitados para HTTP desconhecido. O desvio de um argumento no `index.ts` também foi sincronizado.

Foi acrescentado ao repositório o `deno.json` vazio que acompanha `admin-auth-v2` no deployment. As cinco funções restantes coincidiam com o código de `main` na comparação efetuada.

Esta PR altera intencionalmente mais duas funções relativamente à produção: `asf-proxy-v1` (limite real do corpo HTTP) e `verix-admin-pwa` (correção das rotas e remoção do recurso de presença sem build). Essas duas alterações ainda não foram implantadas.

### 10.9 Falha identificada no cliente ASF — cabeçalhos ausentes no percurso browser

A inspeção dos logs de `function_edge_logs` para as últimas 24 horas encontrou:
- `asf-proxy-v1`: 6.955 respostas HTTP 200; 2.579 HTTP 403; 1.280 HTTP 502; 415 HTTP 504; 71 HTTP 204; 3 HTTP 503.
- O p95 observado foi aproximadamente 0,9 s nas respostas 200, 0,13 s nas 403, 0,51 s nas 502 e 10,1 s nas 504.

O código implantado do relay devolve 403 `invalid_build` quando falta ou não é válido o cabeçalho `X-Verix-Build-Id`. A revisão do cliente encontrou uma diferença funcional:
- O percurso Windows/WinHTTP enviava `X-Verix-Build-Id` e `X-Verix-Client-Token`.
- O percurso browser/`fetch` enviava apenas `Accept` e `Content-Type`, omitindo ambos os cabeçalhos obrigatórios.

A distribuição dos 403 por User-Agent incluía sobretudo Chrome e Edge em Windows, coerente com a utilização do percurso browser. A causa foi, portanto, localizada no cliente e não no endpoint ASF: o relay rejeitava o pedido antes de o encaminhar para a ASF.

A função Edge ativa consultada tinha sido atualizada em `2026-12-23T20:25:45Z`. Desde essa implantação até à consulta de `2026-12-24T10:12Z`, os logs agregados mostram 2.740 respostas 403, 27 respostas 502, 21 respostas 504, 4 respostas 503 e 48 respostas 204 (preflight). Os 403 mantêm-se no runtime ativo porque a correção do cliente ainda não foi publicada. No mesmo intervalo, os 27 erros 502 registados pelo relay tinham causa TLS reportada como `peer closed connection without sending TLS close_notify` (média ~379 ms); os 21 timeouts tinham `AbortError` e média ~8.002 ms, coerente com o limite de 8 segundos do relay. Estes dados reforçam a distinção entre rejeição local de build (403), terminação inesperada da ligação TLS/rede (502) e expiração do timeout upstream (504). Não identificam de forma conclusiva qual dos dois peers TLS — proxy ou ASF — termina a ligação, pelo que não foi alterada a pool de proxies nem o timeout.

**Correção na branch:** foram adicionados os dois cabeçalhos ao `fetch` browser. O novo `tools/verify-asf-client-security-headers.mjs` verifica os percursos browser e WinHTTP e confirma que o CORS do relay permite os dois cabeçalhos. O teste foi integrado nos workflows de auditoria e de publicação.

Os 1.280 HTTP 502 e 415 HTTP 504 continuam por diagnosticar ao nível do upstream/proxy. Esta PR não afirma que esses erros estejam resolvidos. A correção dos cabeçalhos ainda não foi publicada nem validada com uma consulta ASF real em produção.

### 10.10 Segurança e tarefas programadas na base ativa

A análise completa do Supabase Advisor terminou sem avisos de performance ou saúde. Foram encontrados apenas seis avisos informativos de RLS ativo sem políticas nas tabelas internas `verix_daily_error_types`, `verix_daily_metrics`, `verix_daily_metrics_state`, `verix_error_diagnostics`, `verix_lifetime_counters` e `verix_lifetime_query_state`. A consulta direta às permissões confirmou que `anon` e `authenticated` não têm privilégios diretos de leitura/escrita nessas tabelas.

A consulta de permissões a todas as funções `SECURITY DEFINER` no schema `public` não encontrou qualquer função executável por `anon` ou `authenticated`. As RPCs internas examinadas estão limitadas a `service_role`.

Existem cinco tarefas `pg_cron` ativas:
- limpeza do histórico de execuções Cron com retenção de 7 dias;
- retenção de 30 dias em métricas diárias;
- retenção de 30 dias em tipos de erro;
- expiração horária do estado de deduplicação de contadores vitalícios;
- retenção de 7 dias para janelas de rate-limit.

Estas tarefas estão ligadas a retenção e controlo de crescimento da base de dados. Não foram removidas.

### 10.11 Divergência do histórico de migrações

A base ativa regista **187 versões de migração aplicadas**. A pasta `supabase/migrations` no repositório continha 58 ficheiros na revisão consultada. Uma comparação pelos nomes normalizados encontrou 55 registos de produção com nome correspondente e 132 sem ficheiro correspondente no estado atual do Git; cinco ficheiros no Git não tinham correspondência nominal direta na lista ativa.

A comparação por nome não é uma prova de que cada versão tenha sido perdida: podem existir migrações renomeadas, consolidadas, aplicadas manualmente ou removidas após terem sido aplicadas. Porém, prova que a pasta atual não representa o histórico completo do projeto. Exemplo concreto: a base tem a migração `20261207075806_restrict_build_authorization_rpc_to_service_role`, ausente do repositório, e a migração versionada `20261202130000_build_registry_boolean_gate_rpc.sql` ainda concede execução a `anon` e `authenticated`.

Foi acrescentada uma migração futura `20261224120000_restrict_internal_rpcs_to_service_role.sql` para declarar explicitamente o contrato observado em produção nas duas RPCs internas: revogar `PUBLIC`, `anon` e `authenticated`; conceder execução apenas a `service_role`. A migração **não foi aplicada** à base ativa. A reconciliação dos 132 registos sem ficheiro correspondente continua a ser trabalho necessário antes de afirmar que um ambiente novo pode ser reconstruído integralmente a partir do Git.
