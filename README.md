# Weekly Free Claimer

週替わりの無料配布ゲームを探し、取得作業を補助するローカル用ツールです。

## 使い方

初回セットアップ:

```powershell
Install_FreeGameClaimer.bat
```

起動:

```powershell
FreeGameClaimer.bat
```

メニュー:

```text
1. 現在の無料ゲームを一覧表示
2. 無料ゲームページをブラウザで開く
3. 初回ログイン用Chromeを起動する
4. 起動済みChromeで取得する
5. 終了
```

## 注意

- ログイン、セキュリティチェック、CAPTCHA は手動対応が必要です。
- 無料と判定できないチェックアウトでは、最終注文ボタンを押しません。
- `browser-profile/` と `chrome-remote-profile/` にはCookieなどが入る可能性があるため、GitHubに上げないでください。

## 開発用

```powershell
npm.cmd install
npm.cmd run check
npm.cmd test
```
