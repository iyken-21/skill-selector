# Studio

AI と会話しながら、スライドや文書、Web ページ、ダッシュボードを作れるデスクトップアプリです。プログラミングの知識はいりません。

実際に作るのは、Claude Code か Codex という AI です。Studio には、見た目や文章の作り方を AI に教える「スキル」という指示書があり、作るものの種類を選ぶと、それに合うスキルの組み合わせが決まります。

- **作れるもの**：提案スライド、登壇スライド、営業資料、文書の骨格、提案書・仕様書、説明ページ、LP、ダッシュボード、アプリの画面、ポスターなど。できあがりは、基本はブラウザで開ける HTML ファイルです
- **今ある資料を直す**：HTML、Markdown、テキストのファイルを開いて、整える・作り直す・添削する。PowerPoint や Word のファイルは開けません
- **見ながら直す**：右のプレビューで気になる所を押して、そこだけ直せます。テイストや形式（スライド・文書・Web ページなど）も、ボタンで変えられます
- **スキルを足す**：設定画面からスキルを追加したり、ほかの人と共有したりできます

使うには、Studio のほかに **Claude Code**（Anthropic の AI）か **Codex**（OpenAI の AI）のどちらか1つと、そのアカウントが必要です。Studio は無料ですが、Claude Code と Codex には、有料プランの契約か API の利用料がかかります（2026年12月時点）。最新の条件は [Claude の料金ページ](https://claude.com/pricing)と [Codex の料金ページ](https://learn.chatgpt.com/docs/pricing)で確かめてください。

## 使う前に知っておくこと

- **データの送り先**：書いた内容と、AI が読んだ資料は、選んだ AI の会社（Claude Code は Anthropic、Codex は OpenAI）に送られます。社外秘の資料は、会社の決まりを確かめてから使ってください
- **AI が行う操作**：AI は、ファイルの読み書きやコマンドの実行を、途中で確認を求めずに行います。Claude Code では Web の閲覧と検索も同じです。大事なファイルは、控えを取ってから使ってください

## 入れ方

[リリースのページ](https://github.com/iyken-21/skill-selector/releases/latest)から、使っているパソコンに合うファイルをダウンロードします。

| パソコン | ファイル |
| --- | --- |
| Windows | `Studio_<版>_windows-setup.exe` |
| Mac（M1 以降） | `Studio_<版>_mac-apple-silicon.dmg` |
| Mac（Intel） | `Studio_<版>_mac-intel.dmg` |

どちらの Mac か分からないときは、アップルメニューの「この Mac について」を開きます。「チップ」が Apple M… なら M1 以降、「プロセッサ」が Intel なら Intel です。

Studio は Microsoft や Apple の署名や確認を受けていないため、入れるときや初めて開くときに警告が出ることがあります。次の手順で警告を外すのは、上のリリースのページからダウンロードしたファイルだけにしてください。会社のパソコンでは、管理者に確かめてから入れてください。

### Windows

ダウンロードした `windows-setup.exe` を開くと、インストールが始まります。途中で警告が出たら、次のようにします。

- **Edge で「一般的にダウンロードされていません」と出た**：ファイル名の右の「…」から「保存」を選び、続けて「保持する」を選びます
- **「Windows によって PC が保護されました」と出た**：「詳細情報」を押し、「実行」を押します

### Mac

`.dmg` を開き、Studio を「アプリケーション」フォルダーに入れます。

初めて開くときに「開発元を検証できないため開けません」と出たら、次のようにします。

1. 「システム設定」の「プライバシーとセキュリティ」を開きます
2. 下のほうにある Studio の「このまま開く」を押します

「壊れているため開けません」と出たときは、ターミナルで次を実行してから開き直してください。ダウンロードしたアプリに Mac が付ける目印を外すコマンドです。

```sh
xattr -dr com.apple.quarantine /Applications/Studio.app
```

## Claude Code か Codex をつなぐ

Studio は、資料づくりそのものを Claude Code か Codex に任せます。どちらか1つを使える状態にしてください。ターミナルを使いたくない場合は、Claude のデスクトップアプリから Claude Code を入れる方法をおすすめします。

### Claude Code を使う場合

次のどちらかで入れます。

- **Claude のデスクトップアプリから**：Claude アプリの「Code」画面で、一度何か話しかけます。このとき Claude Code がダウンロードされ、Studio が自動で見つけます
- **コマンドで入れる**：Mac はターミナルで `curl -fsSL https://claude.ai/install.sh | bash`、Windows は PowerShell で `irm https://claude.ai/install.ps1 | iex` を実行します

入れたら Studio の「設定」を開き、「状態を調べ直す」を押します。続けて「ブラウザでログインする」を押し、Claude のアカウントでログインします。

### Codex を使う場合

1. [Codex の公式の案内](https://learn.chatgpt.com/docs/codex/cli)に沿って、Codex CLI を入れます
2. ターミナル（Windows は PowerShell）で `codex login` を実行してログインします
3. Studio の「設定」を開き、「状態を調べ直す」を押します
4. Codex を選び、「保存」を押します。最初は Claude Code が選ばれています

### 「インストールされていません」と出るとき

入れたのに見つからない場合は、設定画面の「本体の場所」にある「選ぶ…」で、本体（`claude.exe` や `codex` などのコマンド）を自分で選べます。

## 使い方

1. **始め方を選ぶ**：画面の右で、どちらかを選びます
   - 「新しく作る」：作るものの種類（提案スライド、ダッシュボードなど）を選びます。合うスキルの組み合わせが決まります
   - 「今ある資料を直す」：「ファイルを選ぶ…」を押して、直したいファイルを開きます
2. **下の入力欄に書く**：作りたいもの・直したいことを書いて送ります（例：「新入社員向けに、経費精算のやり方を5枚のスライドにして」）
3. **見ながら直す**：右のプレビューで気になる所を押して、直したいことを書きます

Studio に同梱しているスキルは4つです。組み合わせに入っているほかのスキルは、パソコンに入っているものだけが使われます。足りないスキルは、設定画面の「スキル」から追加できます。

作ったファイルは「書類」フォルダーの中の `Studio` フォルダーに保存されます。ファイルの切り替えや会話の履歴は、画面上部のファイル名から開けます。

## 更新

新しい版が出ると、Studio を開いたときに知らせが出ます。「更新する」を押すと、新しい版に入れ替わって再起動します。このとき、作業中の依頼は止まります。設定画面の下にある「更新を確認」からも確かめられます。

---

## Claude Code 用のスキルだけを使う

ターミナルを使う人向けです。`skill/` は、Studio と同じ考え方で「作るものに合うスキルの組み合わせ」を選ぶ、Claude Code 用のスキルです。アプリを使わず、Claude Code の中で使いたい場合はこちらを入れます。

```sh
git clone https://github.com/iyken-21/skill-selector.git
cd skill-selector
mkdir -p ~/.claude/skills
./install.sh
```

`~/.claude/skills/skill-selector` にリンクが作られ、どのプロジェクトの Claude Code からも `/skill-selector` で呼べるようになります。リンク先は取得した `skill-selector` フォルダーの中なので、このフォルダーを消したり移したりしないでください。

## 開発する人へ

### 構成

| 場所 | 中身 |
| --- | --- |
| `app/server/` | アプリの本体になるサーバー（Bun + TypeScript）。Claude Code・Codex の呼び出し、ファイルの読み書き、スキルの管理 |
| `app/server/engines/` | Claude Code と Codex の呼び出し方と、本体の探し方 |
| `app/public/` | 画面（HTML・CSS・素の JavaScript） |
| `app/catalog/catalog.yaml` | 作るものの種類と、それぞれに使うスキルの組み合わせ |
| `app/skills/` | アプリに同梱するスキル |
| `app/desktop/` | デスクトップアプリの外側（Tauri v2）。サーバーを起動し、画面を開き、更新を確かめる |
| `skill/` | Claude Code 用のスキル（`install.sh` で入れる） |
| `.github/workflows/desktop.yml` | 配布用のビルドとリリース |

デスクトップアプリは、同梱した Bun でサーバーを起動し、`http://127.0.0.1:<空いているポート>` を画面として開きます。作業フォルダーは「書類/Studio」、設定やデータはアプリのデータフォルダーに置きます。

### ブラウザで動かす

[Bun](https://bun.sh) が必要です。

```sh
cd app
bun install
bun run start   # http://127.0.0.1:4310
```

### テスト

```sh
cd app
bun test
bunx tsc --noEmit -p .
```

### デスクトップアプリをビルドする

Bun に加えて、Rust と [Tauri の前提ソフト](https://v2.tauri.app/start/prerequisites/)が必要です。

```sh
cd app/desktop
bun install
bun run dev     # 開発用に起動する
bun run build   # 配布用にビルドする
```

Rust 側を直したら、`app/desktop/src-tauri` で `cargo fmt` と `cargo clippy -- -D warnings` を通してください。

### 試作版を作る（Windows）

Windows 版だけを試したいときは、Actions の画面で「試作版」に印を付けて動かします。リリースは作らず、その実行の成果物からダウンロードできます。

### リリース

更新ファイルの署名には、リポジトリの Secrets に入れた `TAURI_SIGNING_PRIVATE_KEY` と `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` を使います。対になる公開鍵は `tauri.conf.json` に入っています。

1. 版を上げます。次の3か所をそろえます
   - `app/desktop/src-tauri/tauri.conf.json` の `version`
   - `app/desktop/src-tauri/Cargo.toml` の `version`
   - `app/desktop/src-tauri/Cargo.lock` の `studio` の `version`
2. main に push し、ビルドを動かします

   ```sh
   gh workflow run desktop --ref main
   ```

3. Windows・Mac（Apple Silicon）・Mac（Intel）の3つがそろうと、リリースが公開されます。公開と同時に `latest.json` が更新され、配ったアプリは次に開いたときにそれを見て、更新するかを利用者に聞きます

#### 失敗したとき

Apple Silicon 版のビルドは、GitHub のマシンが混んでいると「The job was not acquired by Runner」で取り消されることがあります。その場合は `gh run rerun <実行の ID> --failed` でやり直してください。

## ライセンス

[MIT](LICENSE)

`app/skills/` に同梱している次のスキルは、それぞれの作者のものです（いずれも MIT ライセンス）。

- [hire-your-mck](https://github.com/brianlee0113/hire-your-mck)
- [natural-slides](https://github.com/yoshitakagiii/natural-slides)
- [plain-sheet](https://github.com/kenichiota0711/plain-sheet)
