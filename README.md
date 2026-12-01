# Quem sou eu?

Jogo online de adivinhação para jogar com os amigos pelo navegador (celular ou computador).
Cada pessoa recebe um personagem escolhido por um amigo — todo mundo vê o seu, menos você.
Na sua vez, faça perguntas de sim/não até descobrir quem você é.

**Jogue em:** https://quemsoueu.iagofreire.dev

![Tela inicial do Quem sou eu?](docs/inicio.png)

## Como jogar

1. Alguém cria uma sala e recebe um **código de 4 letras** (ou um link para mandar no grupo).
2. Os amigos entram com o código ou pelo link — pelo link só precisam digitar o nome.
3. O host inicia: o jogo **sorteia** para cada um o amigo de quem vai escolher o personagem.
4. Quando todos escolhem, a partida começa numa **ordem aleatória**.
5. Na sua vez você tem **1 minuto** para fazer uma pergunta para todos. Os outros respondem
   (Sim / Não / Talvez / Não sei, ou por escrito) e a vez **passa sozinha** quando todos responderem.
6. Em vez de perguntar, você pode **chutar** quem é. Acertou: sai da roda e entra no ranking.
   Errou: perde a vez.
7. O jogo segue até **todo mundo acertar** ou o host encerrar. No fim aparecem o ranking e o
   histórico completo da partida.

## Funcionalidades

- Salas por código ou link, com reconexão automática se a página recarregar.
- Ninguém vê o próprio personagem; o personagem de quem está perguntando aparece em destaque para os outros.
- Chute tolerante: ignora acentos e maiúsculas, e aceita só o primeiro nome
  (`harry` acerta "Harry Potter", `pele` acerta "Pelé"; artigos como "O" não contam).
- Opções da sala (escolhidas pelo host ao criar, editáveis no lobby):
  - **Modo ao vivo** — para jogar em call ou presencialmente: a pergunta é falada, quem está na vez
    só libera as respostas, e valem apenas as respostas prontas (sem histórico).
  - **Histórico** — perguntas anteriores com a porcentagem de cada resposta e filtro "Só as minhas".
  - **Respostas escritas** — permite digitar uma resposta além das prontas.
- Controles do host: remover jogadores (em qualquer fase), marcar que alguém acertou, pular vez e encerrar.
- Layout pensado para celular.
- A cada vez que o servidor sobe, os arquivos ganham uma versão nova (mostrada no canto da tela)
  e as páginas abertas recarregam sozinhas — sem cache antigo.

## Rodando localmente

Requisitos: [Node.js](https://nodejs.org) 18 ou mais novo.

```bash
npm install
npm start
```

Abra http://localhost:3000. A porta pode ser trocada com a variável `PORT`.

### Testes

```bash
npm test
```

## Publicando com Cloudflare Tunnel

O jogo roda na sua máquina e fica acessível pela internet através de um
[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/),
sem abrir portas no roteador.

**Teste rápido (endereço temporário `*.trycloudflare.com`):**

```bash
cloudflared tunnel --url http://localhost:3000
```

**No seu domínio (endereço fixo):**

```bash
cloudflared tunnel login
cloudflared tunnel create quem-sou-eu
cloudflared tunnel route dns quem-sou-eu quemsoueu.seudominio.com
```

Depois copie `cloudflared.example.yml` para `cloudflared.yml`, preencha o ID do tunnel, o caminho
do arquivo de credenciais e o seu hostname, e rode:

```bash
cloudflared tunnel --config cloudflared.yml run
```

> Se você já tem um `~/.cloudflared/config.yml` de outro projeto, sempre passe `--config cloudflared.yml`
> para os comandos deste jogo — senão o cloudflared usa o tunnel errado.

### Windows: tudo com dois cliques

O arquivo `iniciar.bat` faz tudo sozinho e abre duas janelas: o servidor do jogo e o tunnel.
Toda vez ele roda `git pull` antes (se a pasta veio do `git clone`), então fechar as janelas e
abrir o `.bat` de novo já sobe a versão mais recente.
Na primeira vez numa máquina ele:

1. Instala o Node.js e o `cloudflared` com o `winget`, se faltarem.
2. Roda `scripts/setup-tunnel.js`, que pede o login na Cloudflare pelo navegador (só se a máquina
   ainda não tiver o `cert.pem`), **cria o tunnel** se ele não existir ou **baixa as credenciais**
   se ele já existir em outra máquina, aponta o DNS e gera o `cloudflared.yml`.

Para usar outro domínio ou nome de tunnel, defina `QSE_HOSTNAME` e `QSE_TUNNEL` antes de rodar
(por exemplo `set QSE_HOSTNAME=jogo.seudominio.com`). Para desligar, feche as duas janelas.

> Rode o jogo em **uma máquina por vez**. Com o mesmo tunnel ligado em duas, a Cloudflare divide os
> jogadores entre os dois servidores e as salas deixam de funcionar.

## Estrutura

```
server.js        Servidor HTTP + Socket.IO (salas, eventos, versão anti-cache)
game.js          Regras do jogo, sem rede (salas, sorteio, turnos, chutes, configurações)
public/          Página do jogo (HTML, CSS e JavaScript sem build)
test/            Testes (node:test) das regras e de uma partida completa via socket
iniciar.bat      Inicia servidor + tunnel no Windows
scripts/         setup-tunnel.js: cria o tunnel / baixa as credenciais e gera o cloudflared.yml
```

Tecnologias: Node.js, Express, Socket.IO. As salas ficam só na memória — reiniciar o servidor
encerra as partidas em andamento.
