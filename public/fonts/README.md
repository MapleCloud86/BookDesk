# 阅读字体

本目录是应用自托管的阅读字体，按选择加载并使用浏览器 HTTP 缓存。文件为完整的原始 OTF/TTF，未转换、未子集化、未改变字形或内部字体名称。FontFace 的 ShuanReader* 是浏览器使用的别名。

- 黑体：Source Han Sans CN Regular 2.005，来自 https://github.com/adobe-fonts/source-han-sans/tree/release/SubsetOTF/CN ，许可见 SourceHanSans-LICENSE.txt。
- 宋体：Source Han Serif CN Regular 1.000，来自本机已安装的 SourceHanSerifCN-Regular-1.otf；项目 https://github.com/adobe-fonts/source-han-serif ，许可见 SourceHanSerif-LICENSE.txt。
- 霞鹜：LXGW WenKai Screen 1.250，来自本机已安装的 LXGWWenKaiScreen.ttf；项目 https://github.com/lxgw/LxgwWenKai-Screen ，许可见 LXGWWenKai-LICENSE.txt。
- 系统字体：不分发文件，仅调用设备自身字体。

三份字体均保留原始版权与授权信息，按 SIL OFL 1.1 分发，不单独出售字体。原始文件总计约 34.3 MiB；仅加载当前选择，不预加载其它字体。首次加载期间使用系统备用字体，失败显示重试。

| 文件 | 字节数 | SHA-256 |
| --- | --- | --- |
| LXGWWenKaiScreen.ttf | 16273268 | `47d304d5020c0391fe4b86aae93f5c9eb63d161528c4a2ce3db0f0897a64edd9` |
| SourceHanSansCN-Regular.otf | 8429224 | `e2bc8a2e7f37474b774fff8db758681ece40bb6947a90d571bce9dd60671a8e4` |
| SourceHanSerifCN-Regular.otf | 11257480 | `1ddaf8183212f81e5b9a5b8c87a24aab8b7d2ff8f05eb3f6eaab341a7a285e58` |
