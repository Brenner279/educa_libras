# Professor — Gestão Docente

Aplicação web responsiva, instalável como PWA e com armazenamento local. A interface foi inspirada nas funções observadas no vídeo enviado: painel diário, calendário semanal, turmas, estudantes, chamada, notas e médias, planejamento, provas, pareceres, aulas particulares e documentos.

## O que já funciona

- Painel de hoje com agenda, indicadores e lembretes.
- Grade semanal e cadastro de horários por turma.
- Cadastro, edição e exclusão de turmas e estudantes.
- Chamada por data com presente, falta e falta justificada.
- Cadastro de avaliações e lançamento de notas diretamente na tabela.
- Cálculo de média atual e nota média necessária nas avaliações restantes para alcançar a meta configurada.
- Criação assistida de planos de aula, provas, gabaritos, versões alternativas e pareceres.
- Para pareceres, a IA recebe apenas modelos genéricos; nomes, notas, médias e frequência são associados aos modelos localmente e não são enviados.
- Gestão simples de aulas particulares e pagamentos.
- Biblioteca de documentos, exportação compatível com Microsoft Word (.doc HTML) e backup/restauração JSON.
- PWA com cache dos arquivos da interface para uso offline. A IA exige conexão com a internet.

## Iniciar

1. Descompacte a pasta.
2. Abra `index.html` em um navegador moderno para testar a versão local.
3. Para instalar como PWA e ativar o cache offline, publique em HTTPS (por exemplo, GitHub Pages) ou execute um servidor local.
4. Cadastre uma turma e estudantes em **Turmas**.
5. Configure a IA em **Ajustes**.

> A versão inicial não tem contas, sincronização entre dispositivos nem banco de dados remoto. Os dados ficam no armazenamento local do navegador. Exporte um backup JSON antes de limpar dados ou trocar de dispositivo.

## Integração de IA — Gemini

A integração utiliza a API Gemini do Google AI Studio, pela API Interactions (interface recomendada pelo Google), não Claude. A tabela oficial de preços lista o `gemini-3.8-flash` com tokens de entrada e saída gratuitos na faixa Free. A cota real é sujeita a limites por projeto/modelo e à elegibilidade da conta; confira a página de limites e a disponibilidade da sua conta. O modelo inicial configurado é `gemini-3.8-flash`; altere o nome nas configurações se o AI Studio indicar outro modelo disponível.

1. Acesse <https://aistudio.google.com/apikey>.
2. Crie uma chave de API em um projeto elegível à faixa gratuita.
3. Copie a chave e cadastre-a em **Ajustes → Inteligência artificial**.
4. Salve as configurações e teste a conexão.
5. Consulte a cota ativa em <https://aistudio.google.com/rate-limit>, os preços em <https://ai.google.dev/gemini-api/docs/pricing> e a documentação da API Interactions em <https://ai.google.dev/gemini-api/docs>.

**Importante sobre a chave:** para teste individual, o aplicativo pode chamar a API diretamente; a chave fica no armazenamento local do navegador e não é incluída no backup. Isso não é a opção adequada para um produto público multiusuário. Para publicar para outras pessoas, use um backend/proxy com segredo de servidor, por exemplo o Worker opcional abaixo.

## Proxy opcional no Cloudflare Workers

O arquivo `cloudflare-worker.js` mostra um endpoint simples para manter a chave no servidor. Ele também utiliza a API Interactions.

1. Crie um Worker no painel do Cloudflare e cole o conteúdo de `cloudflare-worker.js`.
2. Em **Settings → Variables and Secrets**, adicione `GEMINI_API_KEY` como *Secret*.
3. Configure `ALLOWED_ORIGIN` com a origem pública do site (por exemplo `https://usuario.github.io`). Evite `*` em um serviço público.
4. Publique o Worker. A URL final deverá terminar em `/api/generate`.
5. Em **Ajustes** no aplicativo, deixe a chave local vazia e preencha **URL do proxy seguro** com a URL do Worker.

Para uso público real, implemente também autenticação, limites por usuário, proteção contra abuso, monitoramento, política de privacidade e controles de acesso. O Worker deste exemplo é um ponto de partida, não uma solução completa de produção.

## Privacidade e LGPD

- Turmas, nomes, notas, chamadas e documentos permanecem no navegador até que o usuário exporte ou envie algo.
- Ao gerar pareceres, a IA recebe apenas quatro textos-modelo genéricos; a aplicação associa cada modelo aos estudantes localmente, usando as médias já registradas. Nenhum nome, nota ou frequência é enviado no pedido de IA.
- A faixa gratuita do Gemini pode usar prompts e respostas para aprimorar produtos; revisores humanos podem processá-los. Os termos dizem para não enviar informações pessoais, confidenciais ou sensíveis aos serviços gratuitos. O aplicativo pede uma confirmação antes de cada chamada e mantém os dados dos estudantes fora dos prompts.
- Revise todo material gerado pela IA. Não use pareceres automáticos como decisão final sobre estudantes.

## Limitações desta versão

- Os documentos são exportados em `.doc` compatível (HTML), não em `.docx` nativo.
- A sincronização em nuvem, autenticação, permissões por professor, integração com diário oficial e importação automática de planilhas ainda não estão implementadas.
- O cálculo de “precisa nas próximas” é uma média simples das avaliações planejadas; adapte o critério se sua escola utilizar pesos ou regras específicas.

### Restrição de uso por idade

Os termos adicionais atuais da API Gemini dizem que o serviço não deve ser usado como parte de aplicações direcionadas a menores de 18 anos ou provavelmente acessadas por esse público. Esta versão deve permanecer como ferramenta de uso exclusivo do professor adulto; não a disponibilize para estudantes. Consulte os termos oficiais antes de qualquer publicação ou ampliação do público: <https://ai.google.dev/gemini-api/terms>.
