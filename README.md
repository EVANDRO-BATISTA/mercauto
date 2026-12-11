# MECAUTO

Sistema local de autoatendimento para mercado autônomo. O backend Express serve as páginas mobile-first da loja e o painel administrativo, mantém os dados em SQLite e publica eventos de vendas por Server-Sent Events (SSE).

## Requisitos

- Node.js 22.13 ou superior e npm. O SQLite já vem integrado ao Node.js, sem precisar instalar compiladores.
- Windows, Linux ou macOS; o servidor e a pasta de comprovantes devem estar acessíveis no mesmo computador/rede local.

## Instalação e execução

### Windows — primeira execução

```powershell
cd "C:\caminho\para\mercauto"
npm install
npm start
```

Ou dê duplo clique em **Iniciar MECAUTO.bat**. Na primeira execução, o iniciador instala as dependências automaticamente e inicia o servidor. É necessário ter Node.js 22.13 ou superior instalado.

Na primeira inicialização, o MECAUTO cria `server/.env`, gera credenciais administrativas seguras e as mostra no terminal. Guarde a senha exibida. Nas próximas execuções, basta `npm start` ou abrir novamente **Iniciar MECAUTO.bat**. O usuário inicial é `admin`.

### Atualizar no servidor Windows

O servidor busca as atualizações publicadas no GitHub; alterações que ainda estejam apenas na máquina de desenvolvimento não serão baixadas. Na máquina de desenvolvimento, envie as alterações para a branch `main`:

```powershell
git add .
git commit -m "Descreva a atualização"
git push origin main
```

No servidor, instale Git for Windows e Node.js 22.13 ou superior. Faça a clonagem inicial em `C:\MECAUTO` e instale as dependências:

```powershell
git clone https://github.com/EVANDRO-BATISTA/mercauto.git C:\MECAUTO
cd C:\MECAUTO
npm ci
```

Inicie o MECAUTO uma vez para criar `server/.env` e os dados locais, e configure o serviço do Windows para usar essa pasta. Nas atualizações seguintes, pare o serviço, execute `Atualizar MECAUTO.bat` e inicie o serviço novamente. O script atualiza somente a branch `main`, aceita o remoto oficial com ou sem o sufixo `.git` e, após confirmação, substitui alterações e commits locais em arquivos versionados pelos arquivos remotos. O `.env`, o banco SQLite em `server/data` e os arquivos em `server/uploads` não são versionados e permanecem no servidor. O script executa `npm ci`. Faça cópia de segurança dos dados locais antes de atualizações importantes.

### Linux/macOS

```sh
npm install
npm start
```

Opcionalmente, copie `server/.env.example` para `server/.env` e ajuste a porta, os caminhos de dados ou o limite de upload. Não é necessário preencher usuário, senha ou segredo de sessão: eles são gerados automaticamente na primeira inicialização. Não publique `server/.env`.

As pastas do banco e das fotos são criadas automaticamente quando necessário. O banco SQLite fica em `server/data/mecauto.sqlite`. Não apague nem publique esse arquivo: ele contém o catálogo, vendas, configurações e hashes/sessões administrativas.

Depois de iniciar:

- Acesso/instalação PWA: `http://localhost:3000/` (selecione Loja ou Administração)
- Loja: `http://localhost:3000/loja`
- Painel: `http://localhost:3000/admin`

Entre no painel com as credenciais exibidas na primeira inicialização. Cadastre os dados do PIX e uma pasta de comprovantes existente, depois cadastre os produtos. O painel confirma se o processo do MECAUTO consegue ler e gravar na pasta escolhida.

### Instalar como aplicativo

Abra a página inicial em um navegador compatível e use **Instalar MECAUTO** (ou o menu do navegador para instalar/adicionar à tela inicial). No iPhone/iPad, use **Compartilhar → Adicionar à Tela de Início**. Para instalação PWA em celulares na rede local, o endereço precisa estar em HTTPS; HTTP é aceito pelos navegadores apenas em `localhost`. Ao abrir o aplicativo, escolha Loja ou Administração.

### Acesso por celular na rede Wi-Fi

1. Em `server/.env`, configure `HOST=0.0.0.0` e reinicie o MECAUTO. Assim o servidor atende tanto `http://localhost:3000` no computador quanto conexões pela rede.
2. Conecte o servidor e os celulares à rede local do estabelecimento e descubra o IPv4 do servidor com `ipconfig` no Windows.
3. Em outro dispositivo, abra `http://IP-DO-SERVIDOR:3000/` para escolher Loja/Administração. Se necessário, permita conexões TCP de entrada na porta configurada (padrão `3000`) no perfil **Privado** do Firewall do Windows.
4. Para instalar como PWA no mesmo computador, use `http://localhost:3000/` no Chrome/Edge e escolha **Instalar MECAUTO** no menu do navegador. Instalação PWA em outro dispositivo pelo IP exige HTTPS com certificado confiável nesse dispositivo; o acesso HTTP continua funcionando para uso normal, mas não permite instalação PWA.
5. O servidor pode publicar HTTPS configurando `HTTPS_PORT=3443`, `HTTPS_PFX_FILE` e `HTTPS_PFX_PASSPHRASE` em `server/.env`. O certificado precisa conter o IP/nome usado e ser confiável em cada celular; mantenha o arquivo PFX e a senha protegidos e não os compartilhe.
6. Nesta instalação local, o certificado público para confiança dos dispositivos está em `server/data/https/mecauto-root.cer` e o acesso HTTPS usa `https://IP-DO-SERVIDOR:3443/`. Transfira o `.cer` por um meio confiável e instale-o como autoridade confiável em cada dispositivo antes de abrir o endereço HTTPS. Reserve o IP no roteador: o certificado atual inclui o IP local desta máquina.

Se o Wi-Fi estiver classificado como **Público**, o Firewall do Windows pode bloquear conexões de outros dispositivos. Em uma rede confiável do estabelecimento, use o perfil **Privado** e permita apenas as portas TCP necessárias. Não exponha este serviço diretamente à internet.

## Fluxo de compra e limitações

- O PIX é um BR Code estático local, com o valor exato da compra e a chave cadastrada. O cliente também pode copiar o payload.
- O servidor não consulta o banco nem confirma liquidação PIX. O comprovante é enviado pelo cliente; o fornecedor deve conferi-lo no seu canal bancário.
- O estoque é validado no checkout e novamente no envio do comprovante. Em caso de compras simultâneas, uma venda pode ser recusada no envio se o estoque já tiver sido consumido por outra venda.
- O comprovante é obrigatório e só a venda concluída (com arquivo salvo e baixa de estoque transacional) aparece nos relatórios.
- A identificação do comprador é opcional e, quando informada, aparece nos relatórios e na exportação CSV.
- Os arquivos aceitos são JPG, PNG, WEBP e PDF. O tamanho máximo é controlado por `MAX_RECEIPT_SIZE_MB`.
- As sessões administrativas usam cookie HTTP-only e expiram após 12 horas. Use a aplicação somente em uma rede confiável.

## Banco de dados

O SQLite é inicializado automaticamente em `server/src/database.js`.

| Tabela | Finalidade / colunas principais |
| --- | --- |
| `users` | Usuário e hash de senha do fornecedor. |
| `products` | Nome, SKU, preço em centavos, foto, estoque atual/mínimo e status ativo. |
| `sales` | Status, total em centavos, identificação opcional do comprador, caminho do comprovante e datas da venda. |
| `sale_items` | Itens vendidos com nome e preço unitário copiados para preservar o histórico. |
| `stock_movements` | Entradas, ajustes e baixas de estoque, vinculadas à venda quando aplicável. |
| `system_settings` | Chave PIX, nome/cidade do recebedor, diretório dos comprovantes, logo e cor principal da aplicação. |
| `sessions` | Hash do token, usuário e expiração da sessão administrativa. |

Na página **Usuários admin**, qualquer administrador autenticado pode criar, editar e excluir outras contas. Cada conta tem acesso administrativo completo; não é possível excluir a própria conta conectada e as senhas precisam ter pelo menos 12 caracteres. Ao trocar a senha de uma conta, as outras sessões dessa conta são encerradas.

Na página **Produtos e estoque**, produtos sem vendas nem movimentações podem ser excluídos permanentemente. Produtos com histórico permanecem vinculados aos relatórios e só podem ser desativados. A cor principal da aplicação pode ser escolhida na seção **Configurações** e é aplicada à loja e ao painel.

## API principal

- `GET /api/store/products` — catálogo ativo.
- `POST /api/store/sales` — cria checkout, calcula o total e retorna payload PIX e QR.
- `POST /api/store/sales/:id/receipt` — recebe o comprovante, valida estoque e conclui a venda.
- `POST /api/admin/login`, `GET /api/admin/me`, `POST /api/admin/logout` — sessão local.
- `/api/admin/users` e `/api/admin/users/:id` — gerenciamento de usuários administradores.
- `/api/admin/products` e `/api/admin/products/:id/stock` — catálogo e movimentação de estoque.
- `GET /api/admin/dashboard` e `GET /api/admin/events` — resumo e eventos SSE.
- `GET /api/admin/sales`, `GET /api/admin/sales.csv` e `GET /api/admin/sales/:id/receipt` — relatórios e comprovantes.
- `GET/PUT /api/admin/settings` — configuração de PIX e validação da pasta.
- `POST/DELETE /api/admin/settings/logo` e `GET /api/store/logo` — atualizar, remover e exibir a logo.

As rotas administrativas exigem sessão autenticada. Os valores monetários da API são expressos em centavos (`*_cents`).

Na seção **Configurações** do painel, a logo pode ser enviada ou removida. A imagem é armazenada localmente, validada e exibida na loja e na área administrativa.
