# おかいけい

飲食店の受付で使う、メニュー受注・会計アプリです。

## できること

- メニューをタップして注文し、合計金額を出す
- 選び間違えた品を個別に消せる
- ごはん大盛りと麺大盛りを追加料金で付ける
- 現金、交通系IC、QRコード、クレジット、電子マネー、商品券で会計する
- 現金のときは電卓でお預かりとおつりを出す
- 受注番号を表示する
- メニュー、価格、在庫を自由に登録する
- 残り僅かになると色が変わり、残り個数を表示する
- 今日の累計売上、品目別売上、棒グラフ、支払い方法別、今月の売上を見る

## 公開先

- GitHub: https://github.com/nobu5129maki-crypto/okaikei
- エックスサーバー: https://xs519923.xsrv.jp/okaikei/

## アップロード

変更のたびに GitHub へ push し、続けてエックスサーバーへ上げます。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/upload-xserver.ps1
```
