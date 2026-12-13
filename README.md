# Dhjulian's Game

Jogo de cartas online de masmorra (3 a 9 jogadores) baseado no livro de regras do projeto: chute portas, derrote monstros, use
raças, classes, itens, runas, poções e maldições, e seja o primeiro a chegar ao **nível 20**.

- **Next.js 16** (App Router) + **TypeScript** + **Tailwind CSS 4** + **ESLint**
- **SQLite** com **Prisma 7** (`@prisma/adapter-better-sqlite3`): o banco é um arquivo em `prisma/jogo.db`, criado sozinho
- Contas só com **usuário e senha** (bcrypt + sessão em cookie httpOnly guardada no banco)
- **Salas** com código de convite, sala de espera e **reconexão** (o estado da partida fica no banco)
- **Tempo real** com Server-Sent Events, sem serviço externo
- **Bots** com IA nas salas online e no modo local, com **dificuldade de 1 a 30** escolhida ao criar a sala
- **Modo local** (`/local`): partida contra bots rodando só no navegador, sem conta e sem banco (salva no aparelho)
- Layout para celular com abas (Mesa, Você, Jogadores, Histórico)
- **Cartas editáveis em JSON** (pasta [`cartas/`](cartas/LEIA-ME.md)): qualquer pessoa altera ou cria cartas mudando textos e números
- **Visual de cartas de verdade**: moldura de metal pela raridade (cobre, bronze, prata, ouro, ferro negro), gema no topo pelo tipo, runas circulando itens encantados; segure uma carta para erguê-la e toque para virar e ler o verso
- **Trilha sonora dinâmica** (gerada com Web Audio, sem arquivos): muda entre exploração, combate, chefe lendário, vitória e derrota; efeitos sonoros e **animações Lottie** (`public/animacoes/`) em eventos como subir de nível, combate, monstro derrotado, morte, maldição, runa e fim de jogo
- Ameaçar atrapalhar (pedir tesouros para não atrapalhar) e desistir da partida
- **Modo ranqueado** (6 jogadores) com fila por rating, **rating estilo Elo** e **ranking** na página principal

## Rodando localmente

Requisitos: Node 20.9+. Não precisa instalar banco de dados: o SQLite fica no arquivo `prisma/jogo.db`.

```bash
npm install            # também gera o Prisma Client
npx prisma migrate dev # cria prisma/jogo.db com as tabelas
npm run dev
```

Abra `http://localhost:3000`, crie uma conta, crie uma sala e mande o código (ou o link) para os amigos.

Scripts úteis:

| Script | O que faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento |
| `npm run build` / `npm start` | Build e servidor de produção |
| `npm run lint` | ESLint |
| `npm run typecheck` | Verificação de tipos |
| `npm test` | Testes do motor de regras (Vitest) |
| `npm run db:migrate` | Nova migração em desenvolvimento |
| `npm run cartas:validar` | Confere os arquivos de cartas e mostra erros em português |
| `npm run cartas:docs` | Gera `cartas/EFEITOS.md` (lista de efeitos disponíveis) |
| `npm run animacoes` | Regera as animações Lottie em `public/animacoes/` (pode trocar qualquer uma por outra Lottie de mesmo nome) |

## Deploy no Pterodactyl (ou outro servidor com Node.js)

Use um egg de Node.js (versão 20.9 ou mais nova) com pelo menos **1,5 GB de RAM**. A compilação cabe em ~1,1 GB
(contando o cache de arquivos, como o painel conta): os tipos são conferidos antes do `next build`
(`next typegen && tsc --noEmit`), não junto, e ela usa um núcleo só, porque dentro do container o Node e o Turbopack
veem todos os núcleos da máquina e abrem processos e linhas por núcleo, cada linha guardando memória já liberada (numa
máquina grande passava de 2 GB e o painel matava a compilação: código 137, "Out of memory"). O `deploy/start.cjs`
define na compilação `TURBO_TASKS_AVAILABLE_PARALLELISM=1`, `TOKIO_WORKER_THREADS=1`, `RAYON_NUM_THREADS=1`,
`MIMALLOC_PURGE_DELAY=0` e `MIMALLOC_ARENA_EAGER_COMMIT=0`; com RAM sobrando, `TURBO_TASKS_AVAILABLE_PARALLELISM` e
`TOKIO_WORKER_THREADS` no painel (ex.: `4`) deixam a compilação mais rápida.

1. Copie [`deploy/iniciar.cjs`](deploy/iniciar.cjs) para a raiz do servidor (gerenciador de arquivos → novo arquivo
   `iniciar.cjs`) e use **Main file**: `iniciar.cjs`. A cada inicialização ele baixa a versão mais nova do GitHub
   (variáveis do painel **Git Repo Address** e **Install Branch**; sem elas, este repositório e o `main`) e chama
   [`deploy/start.cjs`](deploy/start.cjs), que instala as dependências, compila quando o código muda, cria/atualiza o
   banco e sobe o servidor na porta do painel (`SERVER_PORT`).
2. O banco SQLite é criado sozinho em `prisma/jogo.db` e tudo é gravado direto nele. Para fazer
   backup, copie a pasta `prisma/` com o servidor parado. As atualizações pelo GitHub não mexem nesses arquivos.
3. O login funciona tanto por `http://IP:porta` quanto por um domínio com HTTPS (o cookie só exige HTTPS quando o
   site é acessado por HTTPS). Ao subir, o console mostra o arquivo do banco em uso e quantas contas ele tem.

Para outro caminho do banco, use `DATABASE_URL="file:caminho/arquivo.db"` no `.env` (relativo à pasta do projeto).

**Vercel:** o SQLite precisa de disco permanente, que as funções da Vercel não têm. Para hospedar lá, seria preciso
voltar para um banco externo (PostgreSQL).

## Modo ranqueado

- **Fila**: procura jogadores com rating parecido (±100 até 30 s, ±250 até 60 s); depois de 60 s a mesa de 6 é
  completada com bots. A tela de busca mostra o tempo, quantos estão online e quantos estão procurando.
- **Colocação**: 1º quem venceu; os demais por nível, desempate pelo bônus dos itens equipados (se ainda igual, empate).
  Quem desiste fica em último e perde 10 a mais.
- **Rating** (`src/lib/rating.ts`): cada partida vira duelos 1x1 contra os outros 5 (vitória 1, empate 0,5, derrota 0),
  comparados com o esperado pela diferença de rating, como no xadrez. K = 48 (0–9 partidas), 32 (10–29), 20 (30+) e
  16 (30+ e rating ≥ 2000). Começa em 1200 e conta desde a 1ª partida; até concluir as 5 de colocação aparece com “?” (provisório). Mínimo 100.
- **Bots**: rating fixo `600 + 50 × (dificuldade − 1)`; a dificuldade de quem completa a mesa acompanha a média dos
  humanos. Toda partida conta, com qualquer número de bots (ganhar de um bot vale conforme o rating do nível dele; duelos contra bots valem metade). Os duelos humano x bot ficam
  guardados em `RankedMatch.results` para recalibrar a tabela.

## Perfil e personagem 3D

- **/perfil** (clique no retrato/nome no lobby): o nome é fixo; dá para trocar a senha (pede a atual e encerra as outras
  sessões abertas) e ver as colocações das últimas partidas, ranqueadas (com a variação de rating) e mesas comuns.
- **Personagem** (só no PC): “Personalizar personagem” abre o editor 3D (three.js, carregado só quando abre). As escolhas
  ficam em 17 bytes no banco (`User.avatar`, formato em `src/lib/avatar.ts`; os perfis antigos têm 15 ou 16 e leem a
  qualidade baixa e o visual normal): sexo, altura (60–310 cm), cor e tamanho do cabelo (loiro, castanho, preto ou
  ruivo), olhos (pálpebra dupla/monólidos), cor da íris (RGB), orelhas (normais/élficas), braços (masculino), busto,
  quadril, cintura e coxas (feminino), a qualidade do modelo 3D (baixa, média ou alta, na aba Geral) e o visual
  (normal ou um liberado por código).
- **Personagem feminina**: a boneca vitoriana comprada no Meshy, em três qualidades
  (`public/personagem/boneca-baixa.glb` ~1,5 MB, `boneca-media.glb` ~3,4 MB e `boneca-alta.glb` ~6,1 MB: o mesmo modelo
  com mais triângulos e texturas de relevo maiores; só a escolhida é baixada, e trocar mostra o aviso de carregando
  até a outra chegar), preparadas por `scripts/boneca.py` a partir dos arquivos originais (malha única com corpo,
  roupa e cabelo, em pose T, e uma textura). O script separa o cabelo pela cor da textura, tira o enfeite do lado
  direito da cabeça (a rosa com o laço e as fitas; o do lado esquerdo fica: o buraco é tapado com cabelo, com a curva
  da cabeça, e o enfeite e a sombra dele pintados na textura do cabelo em volta são repintados continuando os fios;
  a textura do remendo e da faixa em volta dele é pintada achatada num plano, com o tom do cabelo em volta e os fios
  de cima descendo até os de baixo, na cor, no relevo e na rugosidade),
  baixa os braços (pose A), mede cintura, busto e pernas em fatias da malha (assim as deformações caem no mesmo
  lugar nas três), cria as deformações do editor como shape keys (busto, cintura, quadril e coxas, para menos e para
  mais), refaz o pescoço/ombros/alto das costas que o cabelo cobria (para os cabelos curto e médio: uma pele nova por
  cima dos furos, que some em degradê sobre a pele em volta e esconde as sombras de cabelo pintadas na textura; a
  beira dos furos e a da roupa que encosta nela vão para baixo dela, e as pontas de mecha soltas que estavam no corpo
  passam para o cabelo), gera as orelhas de elfo e mede olhos, íris e pálpebras. No navegador
  (`src/components/avatar/boneca.ts`) as deformações são somadas na CPU; o cabelo é cortado no shader pela altura (os
  quatro tamanhos) e recolorido a partir do brilho da textura (loiro é a cor original); a íris azul da textura vira a
  cor escolhida; nos monólidos a pálpebra é redesenhada mais baixa e sem o vinco. Se uma qualidade não carregar, volta
  para a baixa; se nem ela, para a personagem do MakeHuman abaixo (só reserva).
  - Para refazer: ponha os originais em `Modelo/` como `baixa.blend` (ou `.glb`), `media.glb` e `alta.glb` (ficam fora
    do git — é um modelo pago e o repositório é público) e rode `python3.11 -I scripts/boneca.py` com o Blender como
    módulo Python (`pip install bpy==4.4.0`, que pede Python 3.11), ou só algumas: `python3.11 -I scripts/boneca.py
    media=Modelo/outro.glb` (também `blender -b -P scripts/boneca.py -- media=...`). O script grava os `.glb` e os
    endereços com o hash (e o tamanho de cada um) em `src/components/avatar/boneca-arquivo.ts`.
- **Personagem masculino**: o “Elias Thornwood” feito no Meshy, também em três qualidades
  (`public/personagem/boneco-baixa.glb` ~1,0 MB, `boneco-media.glb` ~2,2 MB e `boneco-alta.glb` ~5,0 MB: 10, 30 e 100
  mil triângulos), preparadas por `scripts/boneco.py` (que usa as partes comuns de `boneca.py`). O modelo vem numa
  malha só, já com os braços para baixo; o cabelo fica nela (separado, ganharia uma quina de luz na linha do cabelo) e
  é marcado por vértice (atributo `_HAIR`: as faces do cabelo, achadas pela cor da textura e crescidas até as pontas
  das mechas, e uma volta em torno delas, onde só os pontos com cara de cabelo mudam). O script mede olhos (a íris é
  cinza-esverdeada), cílios e pálpebras, e cria as shape keys dos braços (finos e fortes, medidos pela axila em
  fatias da malha) e das orelhas de elfo. No navegador ele usa o mesmo código da boneca: o cabelo é recolorido (preto
  é a cor original; os reflexos são amaciados para o loiro não ficar com riscas brancas), com as sobrancelhas; a íris,
  os monólidos, a altura e os braços funcionam igual. O tamanho do cabelo não muda (o cabelo é esculpido na malha).
  Se uma qualidade não carregar, volta para a baixa; se nem ela, para o personagem do MakeHuman abaixo.
  - Para refazer: ponha os originais em `Modelo/` como `boneco-baixa.glb`, `boneco-media.glb` e `boneco-alta.glb`
    (fora do git, como os da boneca) e rode `python3.11 -I scripts/boneco.py` (ou `qualidade=arquivo` para só
    algumas). Grava os `.glb` e `src/components/avatar/boneco-arquivo.ts`.
- **Códigos e visuais**: o botão “Código” (com a carta), ao lado de “Aleatório” e “Padrão” no editor, abre a mesma
  carta do código de mesa, com 12 letras. Um código certo libera um visual (`SKINS` em `src/lib/avatar.ts`), que
  aparece como “Visual” na aba Geral (dá para voltar ao normal) e continua com as outras escolhas (altura, cabelo,
  olhos, corpo, qualidade). Os códigos não ficam escritos no repositório: `src/lib/codes.ts` guarda só o SHA-256 de
  cada um (com um prefixo), conferido no navegador. Um visual de um sexo só vale para ele: no outro, volta ao normal.
- **Visual “Noite de gala”** (feminino, liberado por código): vestido preto longo com correntes douradas, luvas e o
  cabelo loiro comprido, feito no Meshy, em três qualidades (`public/personagem/noite-baixa.glb` ~1,3 MB,
  `noite-media.glb` ~2,7 MB e `noite-alta.glb` ~5,7 MB), preparadas por `scripts/noite.py` com o preparo da boneca
  (`boneca.bake`: braços, deformações, olhos, pálpebras e orelhas). O cabelo fica sempre comprido (embaixo dele o
  modelo não tem as costas nem parte do colo, então não há os tamanhos de cabelo); as correntes do colo e o cordão
  das costas, quase da cor do cabelo, ficam no corpo (pedaços finos e mais alaranjados, achados por ilha da textura),
  e as pontas claras das mechas vão para o cabelo. Se uma qualidade não carregar, volta para a baixa; se nem ela,
  para a boneca.
  - Para refazer: ponha os originais em `Modelo/` como `noite-baixa.glb`, `noite-media.glb` e `noite-alta.glb` (fora
    do git) e rode `python3.11 -I scripts/noite.py` (ou `qualidade=arquivo`). Grava os `.glb` e
    `src/components/avatar/noite-arquivo.ts`.
- **Modelo MakeHuman (reserva, se os do Meshy não carregarem)**: corpo, roupa colante, olhos, cílios e os “targets” de forma vêm do [MakeHuman](https://github.com/makehumancommunity/makehuman)
  (licença CC0). `npm run personagem` baixa esses arquivos (numa versão fixa do repositório), divide a roupa colante
  (tronco, mangas, calça, botas), gera os cabelos e grava tudo em `public/personagem/corpo.bin` e `cabelo.bin` (os
  endereços levam o hash do conteúdo, em `src/components/avatar/arquivos.ts`, para nunca ficar arquivo velho em cache).
  No navegador os controles só somam os targets (instantâneo).
- **Roupa** (MakeHuman, reserva): a feminina é um vestido de taverna (corpete vinho justo que marca a cintura, painel com cordão cruzado,
  chemise clara com faixa franzida e mangas bufantes, saia longa e rodada, aberta na frente sobre uma anágua de três
  babados, que sai do corpete sem costura aparente); a masculina, camisa creme de manga longa com gola em V amarrada,
  colete marrom aberto até o quadril, cinto de couro com fivela, bolsa e ponta pendurada, braçadeiras de couro com
  tiras, calça verde-oliva folgada e botas altas com três fivelas. O molde (`src/components/avatar/molde.ts`) é
  recortado por pixel no shader a partir da posição neutra de cada vértice, então o decote quadrado e as cavas saem
  lisos; a saia, as abas do colete, as mangas bufantes, o cinto, as braçadeiras e as tiras das botas são refeitos a
  cada mudança a partir do contorno do corpo.
- **Cabelo**: mechas penteadas sobre a cabeça (`scripts/cabelo.mts`), cada uma uma fita fina com uma textura de fios
  desenhada no navegador (sem imagem para baixar), por cima de uma “touca” na cor da raiz. Comprimentos: curto até o
  começo do pescoço, médio até os ombros, longo até o meio das costas e grande até o quadril (medidos a partir dos
  olhos, proporcionais ao corpo).

## Selo e pergaminho 3D do lobby

O selo de cera da ranqueada, o sinete e os rolos do pergaminho do Salão dos Heróis são modelos 3D gerados no
[Meshy](https://www.meshy.ai) e desenhados com three.js num canvas por cima da mesa, com a mesma perspectiva do CSS
(`src/components/tavern/mesa3d.ts`).

- **Selo** (`selo3d.ts`): o sinete desce no hover; ao clicar ele carimba e as espadas cruzadas com o texto em anel
  aparecem afundadas na cera no instante do impacto.
- **Cartas de código** (`Sinete3D.tsx`): na carta de encontrar sala e na do código de skin, o sinete que carimba é o
  mesmo modelo 3D, em pé num canvas pequeno; o movimento continua no CSS e a cera é a de sempre.
- **Pergaminho** (`rolo3d.ts`): o papel é uma malha que se enrola no rolo de baixo. Clicar fecha e abre o pergaminho,
  com o rolo girando pela mesa, e a escolha fica salva no navegador. O ranking é desenhado numa textura (fonte gótica e
  moedas de posição).
- Sem WebGL, ficam os desenhos 2D de antes.

Para gerar os modelos de novo (cada modelo gasta créditos do Meshy):

```bash
MESHY_API_KEY=... npx tsx scripts/meshy.mts --saida .meshy
```

```bash
npx tsx scripts/lobby3d.mts .meshy
```

O primeiro script cria cada modelo (prévia e textura PBR) e baixa os `.glb` para `.meshy/`. O segundo reduz as
texturas para JPEG de 512 px, ajusta escala e orientação e grava `public/tavern/3d/{selo,sinete,rolo}.glb`.

## Sala de depuração 3D (código 00000)

Escrevendo **00000** na carta do lobby (ou abrindo `/sala/00000`) entra-se numa sala de testes do jogo em 3D. Ela usa
o sistema de salas de verdade (o alfabeto dos códigos não tem "0", então nunca colide com uma sala comum): quem chega
primeiro é o anfitrião, os outros entram com o mesmo código antes de começar, e o anfitrião escolhe de 2 a 9 lugares
e chama bots, como numa mesa comum. A sala não aparece na lista de mesas abertas; quem sumiu há mais de 30 s sai dela
quando outra pessoa chega, e uma partida que ficou sem ninguém volta para a sala de espera. Arquivos em
`src/components/sala3d/` (a cena), `src/game/mesa3d.ts` (o estado da mesa e os bots, no servidor) e a rota
`/api/rooms/[code]/mesa3d` (jogar, pegar de volta, comprar, pôr a mão na mesa, emote).

- **Mesa, cadeira e livro**: gerados no Meshy (multi-imagem → 3D) a partir das folhas de referência em
  `scripts/sala3d/`.
- **Tamanho**: a mesa, as cadeiras e a sala ficam na medida do jogador mais alto. Quem é mais baixo ganha uma pilha de
  livros em cima da cadeira, para ficar na mesma altura em relação à mesa (proporcional ao tamanho), e sobe nela ao
  sentar.
- **Personagens** (`rig.ts`): todos com o personagem do perfil (os bots com aparência sorteada no servidor, igual para
  todos), na qualidade escolhida por quem está vendo. O esqueleto e as animações (andar, parado, de pé até sentado,
  sentado, palmas sentado, joinha sentado) vêm do rigging do Meshy feito sobre os modelos do editor; no jogo os pesos
  do esqueleto são passados para o modelo do editor, que continua com as escolhas do jogador (altura, cabelo, olhos,
  corpo). Sentado, ninguém se mexe à toa (um quadro parado de "sentado") e as mãos ficam apoiadas na beirada da mesa
  (IK; quem não alcança, nas coxas). Os emotes sentado mexem só da cintura para cima (cópias dos clipes só com a
  coluna, a cabeça e os braços): as pernas ficam na cadeira. Por cima da animação:
  - **respiração** bem leve (um ciclo de 3,9 a 4,9 s, diferente para cada um: puxa, solta mais devagar e para um
    instante): o alto das costas estica uns décimos de grau, as clavículas sobem e o pescoço devolve o giro (a cabeça
    não balança); no shader, o peito e a barriga crescem uns 2 mm para a frente;
  - **clavículas**: elas não descem mais de 12° da posição neutra (num dos esqueletos o clipe de sentado do Meshy as
    derrubava 30° e o ombro despencava);
  - **antebraço**: o giro da mão em volta do antebraço (pronação e supinação) vai sendo repartido do cotovelo (nada)
    até o pulso (tudo), como o rádio faz, em vez de torcer tudo no pulso (a pele do pulso virava um laço de bala).
- **Móveis sólidos** (`solido.ts`): a mesa e a cadeira (com a pilha de livros de quem tem, num sólido só) viram campos
  de distância com sinal (a superfície em pontos dos triângulos, o lado de fora achado a partir da borda da grade e a
  distância exata em cada célula de 1 a 1,5 cm). Com eles:
  - a cadeira para antes de as coxas e os joelhos encostarem na mesa, e o quadril desce até as nádegas encostarem no
    assento (ou nos livros), já virado para a mesa;
  - depois da animação de cada quadro, as mãos, os antebraços e os pés que entram num móvel saem dele (IK de dois
    ossos; o pé sai pela soma de todos os pontos que entram, não só o mais fundo, e sentado o joelho abre em vez de
    levantar a perna) e os pés ficam em cima do chão. Os giros por cima do clipe voltam no começo do quadro seguinte
    (o mixer só reescreve um osso quando o clipe muda: numa pose parada eles somariam);
  - no shader do personagem, cada vértice (pele, roupa e cabelo) que ainda fica dentro da mesa, da própria cadeira ou
    do chão sai pela superfície mais perto (os campos vão em texturas 3D): a coxa encosta no assento em vez de entrar.
- **Vestido de pano** (`pano.ts`): as saias da boneca e da Noite de gala são um pano simulado (partículas a cada
  3,5 cm, presas ao esqueleto perto das pernas e cada vez mais soltas para baixo e para longe delas, com gravidade, as
  pernas por dentro e os móveis e o chão por fora). Sentada, a saia fica em cima do assento e cai pela frente e pelos
  lados até o chão; arrastando a cadeira, ela dobra sobre a madeira. Quem já chega sentado tem o pano caindo de cima,
  devagar, no primeiro quadro. Parada, a simulação para. Na placa de vídeo, cada vértice da saia segue as 3 partículas
  mais perto (uma textura com o deslocamento, a normal e a posição delas).
- **Sem atravessar a cadeira**: andando e virando na frente da cadeira a pessoa fica com folga (de lado os pés iam
  para baixo do assento) e para no começo de "sentar", com os pés lado a lado.
- **Entrada** (`cena.ts`): cada um começa em pé longe da sua cadeira (puxada para trás), anda pelo vão entre a sua
  cadeira e a da esquerda (cada vão é de uma pessoa só) até a frente dela, vira para a mesa e senta (quem é baixinho
  põe as mãos no assento e sobe nos livros); depois arrasta a cadeira até a mesa em pulinhos, com as mãos no assento,
  até a barriga ficar a um palmo da beirada. Ninguém atravessa a mesa, as cadeiras ou os outros. A câmera gira em
  volta da mesa e depois vai para os seus olhos ("Pular" adianta; quem volta para a sala depois de 30 s já encontra todos sentados).
- **Cartas** (`cartas.ts`): caixas finas com a frente desenhada num canvas (moldura de metal, arte, textos) e o verso
  do baralho. As cartas da mão ficam em leque, em 3D, presas na sua mão esquerda (embaixo à esquerda da tela; a carta
  nova entra por cima e desce no lugar dela, sem passar pelo polegar); arraste uma até a mesa (ela cai onde você
  soltar, por cima do que estiver embaixo) ou toque nela para jogar num lugar livre na sua frente e à vista (nunca
  atrás do leque).
  Toque num monte para comprar e numa carta da mesa para pegá-la de volta; arrastar fora das cartas olha em volta.
  Tudo vai para o servidor e os outros veem; quando outra pessoa (ou um bot) joga, o braço dela leva a carta até a
  mesa (IK de dois ossos por cima da animação). Os bots põem cartas na mesa e às vezes batem palmas ou fazem joinha.
- **Primeira pessoa**: do seu personagem só aparecem os antebraços e as mãos (o resto some no shader); você segura o
  leque das cartas com as duas mãos: a esquerda prende o maço embaixo e a direita segura a beirada da carta mais à
  direita, um pouco abaixo do meio. Os outros seguram do mesmo jeito, na frente do peito, um leque com o verso das
  cartas. As mãos que seguram são uma mão modelada no Meshy (`public/sala3d/mao-<tipo>-cartas.glb`, vazia: a fenda
  entre o polegar e os dedos foi medida no preparo; a direita é a mesma, espelhada) e as cartas do jogo ficam presas
  na fenda da esquerda: os braços vão até lá por IK (com a orientação da mão e o cotovelo girando para fora, sem
  passar pelo corpo) e, quanto mais cartas, mais finas elas ficam para caber na fenda. Jogando uma carta, a mão
  direita solta o leque e volta depois.
- **Botões** (embaixo à esquerda): **Cartas na mesa** deixa a mão num montinho virado para baixo na sua frente (a
  mão leva o leque até lá; tocar no montinho, comprar ou o mesmo botão pega de volta) e **Emotes**: dedo do meio,
  joinha e bater palmas. Os outros veem (o servidor guarda os últimos emotes). As palmas precisam das duas mãos, então
  as cartas vão para a mesa antes e voltam depois. O **joinha** e o **dedo do meio** vão para onde você está olhando
  (a direção vai junto para o servidor; os bots fazem para alguém da mesa): a mão direita solta o leque (a esquerda
  segura sozinha, um pouco de lado) e o braço vai por IK até a altura em que se seguram as cartas, à frente do ombro e
  na direção do olhar, com o cotovelo dobrado uns 85°, para baixo e para fora (mais dobrado o antebraço ficava em pé e
  a dobra do cotovelo amassava); o tronco vira um pouco e a cabeça olha para lá; no meio, um empurrãozinho para a
  frente. Quem recebe vê o polegar para cima com os dedos dobrados para ele (ou as costas da mão com o dedo do meio);
  você, na primeira pessoa, vê a sua mão embaixo à direita da tela, para onde está olhando. O rig não tem ossos dos
  dedos (e a mão do modelo tem os dedos colados): a mão direita é trocada, enquanto sobe, por uma mão modelada no Meshy
  a partir da mão de cada personagem (`public/sala3d/mao-<tipo>-<gesto>.glb`: a mesma pele, ou a luva preta da Noite
  de gala, o mesmo jeito e as mesmas proporções), virada pela ponta do polegar (ou do dedo), medida na malha; o punho
  e a pulseira do personagem ficam e cobrem a emenda. Se a pessoa joga uma carta no meio do gesto, a mão desce na hora
  e leva a carta depois; se o gesto chega com a mão levando uma carta, ele espera.

Para gerar os modelos de novo (créditos do Meshy: ≈ 30 por móvel; por personagem, 5 do rigging + 3 por animação):

```bash
MESHY_API_KEY=... npx tsx scripts/sala3d.mts gerar mesa cadeira livro
```

```bash
MESHY_API_KEY=... npx tsx scripts/sala3d.mts rig f m n
```

```bash
npx tsx scripts/sala3d.mts preparar
```

Os arquivos brutos ficam em `.meshy/sala3d/` (fora do git); `preparar` grava `public/sala3d/` (mesa, cadeira, livro
e, de cada personagem, só a malha com o esqueleto e as animações).

As mãos dos gestos e a mão esquerda das cartas (≈ 42 créditos cada: imagem → imagem e imagem → 3D). Primeiro, fotos da mão direita de hoje de cada
personagem, de quatro lados (com o Blender como módulo do Python, `python3.11 -m pip install bpy==4.4.0`):

```bash
python3.11 -I scripts/maos.py ref
```

O Meshy desenha cada gesto com essas fotos de exemplo e faz o 3D (o dedo do meio usa também a imagem do joinha do
mesmo personagem; a mão das cartas usa as fotos espelhadas, porque é a esquerda). Dá para pedir só alguns
(`f-cartas`, `m-joinha`...), só a imagem para conferir (`--imagem`) ou só o 3D da imagem que já está lá (`--3d`):

```bash
MESHY_API_KEY=... npx tsx scripts/sala3d.mts maos
```

E o preparo: o pulso no eixo do antebraço, o tamanho da mão do personagem, a cor e a aspereza da pele dele, menos
triângulos e, na mão das cartas, a fenda onde elas ficam (`public/sala3d/mao-*.glb`):

```bash
python3.11 -I scripts/maos.py preparar
```

## Carregamento das páginas

Um véu escuro (`src/components/PageVeil.tsx`) cobre a tela no primeiro carregamento e em cada troca de página
(`src/instrumentation-client.ts`) e só some quando as fontes, as imagens visíveis e os dados da página chegaram
(as páginas seguram o véu com `useVeilHold`). Há limite de tempo (4 s na primeira carga, 2,5 s nas trocas).

## Como funciona

```
cartas/             # TODAS as cartas em JSON (edite aqui) + LEIA-ME.md e EFEITOS.md
src/
  game/catalog/     # carrega e valida os JSON de cartas; registro de efeitos
  game/engine/      # motor de regras puro (sem banco): estado, combate, habilidades, prompts, visão por jogador
  game/bot/         # IA dos bots
  lib/              # Prisma, autenticação, salas (concorrência otimista por versão)
  app/api/          # rotas: auth, salas, ações e stream SSE
  components/       # lobby, sala de espera e mesa de jogo
```

- O **estado completo** da partida fica em `Room.state` (JSON). Cada ação é validada pelo motor no servidor e gravada com
  controle de versão; o cliente só recebe a **visão filtrada** (mãos alheias e ordem dos baralhos nunca saem do servidor).
- Janelas de reação (tempo para interferir antes da vitória, Coisas Ruins, pedidos de ajuda, escolhas) têm prazo; quando
  vencem, o servidor aplica a escolha padrão, então um jogador ausente não trava a mesa. Se o jogador da vez ficar offline por
  mais de 45 s, qualquer um pode pular o turno dele.
- **Tela de batalha**: quando um combate começa, a tela escurece, pisca em branco e vira a caixa do combate. Quem luta
  vê os monstros em cima (toque para ver as cartas que estão nele e as especificações), o próprio lado embaixo (itens,
  cartas de combate, ativas) e os outros jogadores nas laterais, com balões: azul = quer ajudar, roxo = ameaça (toque para
  aceitar ou recusar), verde = deixou passar. Quem está de fora vê o jogador à esquerda e o monstro à direita e pode
  arrastar cartas para um dos lados, ameaçar, pedir para ajudar ou deixar passar. Ao virar ajudante, a tela pisca e muda
  para a visão de quem luta. “Ver mesa” minimiza a tela de batalha.
- **Canto da Sereia** (e Amizade Duvidosa): o jogador encantado luta sempre do lado de quem o obrigou, mesmo contra
  monstros que seduzem o ajudante (Naga) ou a Ilusão Traidora.
- **Poção de Invisibilidade / Pergaminho de Teletransporte** em quem está no combate: sai na hora. Quem luta foge
  (automaticamente do que a carta cobre); o ajudante só deixa o combate.
- **Deixar passar**: vale durante todo o combate; quem deixou passar não ameaça nem pede para ajudar até o combate mudar.
- **Janela de ataque**: quando alguém clica em “Atacar”, os outros têm 60 s para interferir ou “Deixar passar”; qualquer
  ação que mude o combate reinicia o contador.
- **Bots** (`src/game/bot/ai.ts`): simulam as jogadas no próprio motor e procuram o **combo** mais barato de cartas e
  habilidades que vira um combate (o deles, ou o de quem eles querem derrubar), guardando o resto para depois. Procuram
  encrenca quando um combo garante a vitória com folga contra o que os outros podem jogar, avaliam a montagem de
  raça/classe/itens como um todo (Bárbaro sem armadura, Monge sem armas…), vendem o que não usam para subir de nível,
  usam as cartas acima do limite da mão antes de descartá-las e gastam tudo para impedir que alguém chegue ao nível máximo. Pesam o risco de
  fugir (Coisas Ruins), aliam-se a outros bots contra humanos e contra o líder e propõem trocas por itens exclusivos da
  sua raça/classe. Nas salas online, o servidor faz os bots agirem pelo mesmo stream de eventos (um passo a cada
  ~0,9 s); no modo local, o navegador.
- **Cartas**: o motor não conhece cartas pelo nome; ele lê os `"efeitos"` de cada carta (ex.: `bonusContra`, `anula`,
  `naoPersegue`). Assim, cartas novas podem reaproveitar qualquer efeito existente. Veja `cartas/LEIA-ME.md`.
- **Ameaça**: quem não está no combate pode pedir tesouros para não atrapalhar. Se o lutador aceitar, paga com a
  recompensa (se vencer) e quem ameaçou não pode atrapalhá-lo pelo resto da rodada. Sempre que algo muda no combate
  (bônus, monstros, ajudante), todos podem ameaçar e pedir ajuda de novo.
- **Monstro Errante**: no combate, a seu favor (mais níveis e tesouros) ou contra quem luta; fora de combate, para lutar
  agora no seu turno ou de tocaia na porta de outro jogador (ele o enfrenta ao chutar a próxima porta).
- **Desistência**: conta como morte (os outros saqueiam os itens) e o jogador sai da mesa. Se só restarem bots, a sala
  é apagada; se restar um único jogador, ele vence.
- **Reconexão**: basta voltar à sala (o lobby lista “Suas salas”). Recarregar a página ou perder a internet não perde nada.

## Regras e interpretações

A página `/regras` resume as regras e lista todas as cartas. Onde o livro era ambíguo, as escolhas adotadas estão na seção
“Interpretações adotadas” dessa página (por exemplo: o limite do Anão foi tratado como limite de mão, e o Desafio do Guerreiro
dobra os níveis ganhos). As cartas que o livro cita mas não define (Bônus de Monstro, Monstro Errante e Subir de Nível)
foram criadas com nomes próprios.

Os nomes de monstros vêm do SRD 5.1 do D&D (CC-BY-4.0, Wizards of the Coast). O app evita usar nomes de marcas
registradas na interface; troque o título em `src/app/layout.tsx` se quiser outro nome.
