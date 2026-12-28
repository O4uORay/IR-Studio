# IR Sync · Android 第三方组件

本清单适用于 IR Sync 1.2.1。第三方作品分别遵循其原有许可。

| 组件 | 解析版本 | 来源与许可 |
|---|---|---|
| ZXing Core | 3.5.3 | [ZXing](https://github.com/zxing/zxing/tree/zxing-3.5.3) · Apache-2.0 |
| OkHttp | 4.12.0 | [Square](https://github.com/square/okhttp) · Apache-2.0 |
| Okio / Okio JVM | 3.6.0 | [Square](https://github.com/square/okio) · Apache-2.0 |
| Kotlin stdlib / stdlib-common | 2.2.10 | [JetBrains](https://github.com/JetBrains/kotlin) · Apache-2.0 |
| Kotlin stdlib-jdk7 / stdlib-jdk8 | 1.9.10 | [JetBrains](https://github.com/JetBrains/kotlin) · Apache-2.0 |
| JetBrains annotations | 13.0 | [JetBrains](https://github.com/JetBrains/java-annotations) · Apache-2.0 |
| OkHttp 内置 Public Suffix List | 随 OkHttp 4.12.0 | [Public Suffix List](https://publicsuffix.org/) · MPL-2.0 |

[Apache-2.0 全文](licenses/Apache-2.0.txt) · [OkHttp 内置 NOTICE](licenses/Public-Suffix-List-NOTICE.txt) · [MPL-2.0 全文](https://www.mozilla.org/en-US/MPL/2.0/)

依赖树取自 releaseRuntimeClasspath。它包含元数据模块，不表示所有模块都以独立文件打包。Gradle Wrapper 用于构建。JUnit 4.13.2 与 org.json 20240303 只用于测试。

## Public Suffix List · 公开后缀列表

OkHttp 4.12.0 在 APK 中包含 publicsuffixes.gz 与其原始 NOTICE。此列表的源文件依 Mozilla Public License 2.0 提供，见 [许可原文](licenses/MPL-2.0.txt)、[可编辑源](licenses/public_suffix_list.dat) 及 [对应上游快照](https://raw.githubusercontent.com/square/okhttp/4984568367caaf359b82c452bd28b5e192824d1c/okhttp/src/test/resources/okhttp3/internal/publicsuffix/public_suffix_list.dat)。

The corresponding editable source for the Public Suffix List bundled in OkHttp 4.12.0 is provided under MPL 2.0. See [source](licenses/public_suffix_list.dat) and [license](licenses/MPL-2.0.txt).

- SHA-256 (source) E8B273972EB5A70E888BD3E7D7C5B9B04E600A59D69DEF9136A74D70AE6FCDD3
- SHA-256 (publicsuffixes.gz) 9AF43E9995EC749E7A30EEC4E5A87770D7E2027847084A07CCA82060EFF0C791
- [Upstream generation procedure](https://github.com/square/okhttp/blob/4984568367caaf359b82c452bd28b5e192824d1c/okhttp/src/test/java/okhttp3/internal/publicsuffix/PublicSuffixListGenerator.java). Use this exact snapshot, skipping the live download, to rebuild the same list.
