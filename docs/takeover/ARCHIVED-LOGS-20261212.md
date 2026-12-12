# 历史验证日志索引

2026-12-12 整理 dev 时，从当前版本移除了 75 份原始运行日志的跟踪。22 份属于移动端巡检，53 份属于 R1 及 P1R 历史证据。原文仍在提交 [b714ef84](https://github.com/tianszpochika-cmd/PhraseStar/tree/b714ef84fa7b395b8b74d5dcd3d2ed699962277b) 中。历史清单、失败记录和验收结果保持原样。以下文件名按旧版目录列出，摘要按 Git 保存的原始字节计算。

## 查阅方法

有完整 Git 历史时，在仓库根目录用下列命令取出一份历史证据并校验。查看其他日志时将路径换为表中相应行。首次克隆若仅有浅历史，先获取上方提交。

```sh
git show b714ef84fa7b395b8b74d5dcd3d2ed699962277b:evidence/p1r/m2/P1R-M2-002/redesign/R1-002/commands-4.log | shasum -a 256
```

## 历史文件

| 原路径 | 字节 | SHA-256 |
| --- | ---: | --- |
| `docs/takeover/ui-audit-20261013/mobile-login/20261015-title-lifecycle/build-h5.log` | 2443 | `fc016dbe50cb3790372f8bfd6b59f917fd78c582743042ae1df41271613b43e1` |
| `docs/takeover/ui-audit-20261013/mobile-login/20261015-title-lifecycle/typecheck.log` | 129 | `c45dc1312c8dff7902ca895ee453cb02aac3530f093b209cd356ef1443307961` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-resume-root/authority-projection.log` | 1533 | `c4e7d125181ce2d35d28fb380e78a215252c8d6046b1fc6d322acef8bb05f33e` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-resume-root/copy-after.log` | 809 | `ad65ced622890a8bc29e1f93d7dacc70d526cf2934e5f7711bcc27c7a761b1a9` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-resume-root/copy-before.log` | 47380 | `91efbc47379305765fa0aac4da479bf3773195fa720c5e7195941e556287d826` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-resume-root/current-facts-refresh.log` | 4255 | `63c826eb35209e5743d0383cadf5fc6542914cfdecf3b2b3ce0538b6bbef0525` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-resume-root/current-facts.log` | 4252 | `64ce2cec4e6eadecb3c3afe4a642ea517c6f20158a1781085e4504bf44379392` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-resume-root/final-shared-current-facts.log` | 6132 | `ad5377f39dc924f68d3831d45ec744db3fc33adde0682a82780bec826dac5438` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-resume-root/preferences-after.log` | 1772 | `e5c0dcb141c6f8bd0b2c878ab4238c4cef72dfd7e8b92bb072065ccdacf731de` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-resume-root/preferences-before.log` | 2412 | `7bd235469d6feb3b774bbba36224d905e0cbaab134677b5aba8560de97c24244` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-resume-root/related-before.log` | 49516 | `785567748e11d91712278a8ae91900a6b89ba1c856e4f44e1005854c96f18eaa` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-resume-root/typecheck-shared.log` | 129 | `c45dc1312c8dff7902ca895ee453cb02aac3530f093b209cd356ef1443307961` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-root-final-1239/build-h5-8540.log` | 2444 | `cee274075508bce8150bef655eb0ea07035512ec5cfc46d19872f644ff102de2` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-root-final-1239/build-h5.log` | 2445 | `91f1be988b147e8ff1af70e7d26e31a5a46245da0fb1d70d5e1f8ea5cebbcaff` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-root-final-1239/related-modules.log` | 2894 | `a14b2e72dbe99a94dd4e2e204bd705b36278107240ef6d581362f2e8bc76d166` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-root-final-1239/typecheck-8540.log` | 129 | `c45dc1312c8dff7902ca895ee453cb02aac3530f093b209cd356ef1443307961` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-root-final-1239/typecheck.log` | 129 | `c45dc1312c8dff7902ca895ee453cb02aac3530f093b209cd356ef1443307961` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-root-final-1735/build-h5-login-ready.log` | 2443 | `fc016dbe50cb3790372f8bfd6b59f917fd78c582743042ae1df41271613b43e1` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-root-final-1735/build-h5.log` | 2445 | `abc717d17d39f829c237f3a94968c13db106eb1d1ff9221953eb5817b3d03915` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-root-final-1735/related-modules.log` | 8914 | `d22b2e638daf4c0b4a3f54ca39e1754474d0efd54597e87487ab131963571e59` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-root-final-1735/typecheck-login-ready.log` | 129 | `c45dc1312c8dff7902ca895ee453cb02aac3530f093b209cd356ef1443307961` |
| `docs/takeover/ui-audit-20261013/mobile-onboarding/20261015-root-final-1735/typecheck.log` | 129 | `c45dc1312c8dff7902ca895ee453cb02aac3530f093b209cd356ef1443307961` |
| `evidence/p1r/m2/P1R-M2-002/redesign/R1-002/commands-4.log` | 1521 | `182873002cabe58c476f256bf33ba250449c273e499b8eb72e004610aaf34142` |
| `evidence/redesign/2026-10-07/R1-001-current-source/browser-default-launch.log` | 1375 | `22735cba19491d85ca9f3f3fe18e49f82b2fd5c27ef8617195fa9c7d25f74fce` |
| `evidence/redesign/2026-10-07/R1-001-current-source/browser-run.log` | 1185 | `d430b48e2b68f54384a88aa35ba0d565c7fdd1e74634deacfd826ac31398fbff` |
| `evidence/redesign/2026-10-07/R1-001-current-source/existing-tests.log` | 5765 | `539e7bf8cdb6d8a6cbef924f36810d44e2109c9d7176db2eceec1a10e1ed2317` |
| `evidence/redesign/2026-10-07/R1-001-implementation/browser-first-run.log` | 503 | `ababa150da7b924886f9edc23c5d4f6a15c1829fea06dd88505997074fd9e59e` |
| `evidence/redesign/2026-10-07/R1-001-implementation/browser-run-first-pass.log` | 995 | `9ccc81a212c35a5a9d0fb6479078e01424ac8417a224349f2fb7e91a3a8ac96a` |
| `evidence/redesign/2026-10-07/R1-001-implementation/browser-run.log` | 995 | `9ccc81a212c35a5a9d0fb6479078e01424ac8417a224349f2fb7e91a3a8ac96a` |
| `evidence/redesign/2026-10-07/R1-001-implementation/build-final-raw-attempt.log` | 23613 | `8b02ec0f9990bb2a5dc46245a8e9ef6af8932c8b618c2a8dfbd62829b06f9cd4` |
| `evidence/redesign/2026-10-07/R1-001-implementation/build-final.log` | 23615 | `b6e476a7d365b1b131e3305a572f740b438d806a5f53ac29e82bc7850565c4df` |
| `evidence/redesign/2026-10-07/R1-001-implementation/build.log` | 23382 | `6407b9c9bc77fb688fca7aa163af2c3932724d3e535fecf8c0a699fe10644b91` |
| `evidence/redesign/2026-10-07/R1-001-implementation/projection-branches-onresponse-first.log` | 89 | `067d2c5bad928b8e64dc6923a02d9f42d99e13f8fc517a4bd6ad9cafb8d0710a` |
| `evidence/redesign/2026-10-07/R1-001-implementation/projection-branches-raw-attempt.log` | 89 | `067d2c5bad928b8e64dc6923a02d9f42d99e13f8fc517a4bd6ad9cafb8d0710a` |
| `evidence/redesign/2026-10-07/R1-001-implementation/projection-branches.log` | 89 | `a4fdbd9b8b3241b885453d6cb291b265019bcf42f7197804fe7953f16e0f510d` |
| `evidence/redesign/2026-10-07/R1-001-implementation/projection-nonempty-final.log` | 88 | `5efce2fa5d9e3765b72d0b835922aa5fb8d0187e0058efc6b63b8e8be98c4e11` |
| `evidence/redesign/2026-10-07/R1-001-implementation/test-r1-001-final-raw-attempt.log` | 36148 | `3960b8cfc47d75d1fb093b6f17ebfe61a04cd37d7f1ac76139d75b8c208a1dda` |
| `evidence/redesign/2026-10-07/R1-001-implementation/test-r1-001-final.log` | 999 | `acb7de641cfb95c7db9549de9845491fe2e57804fc75c1e6c821c448a1d14386` |
| `evidence/redesign/2026-10-07/R1-001-implementation/test-r1-001.log` | 773 | `a53cafb976a81af423812322b503bf90052bfcf75f6d4787a37c52634d581a3e` |
| `evidence/redesign/2026-10-07/R1-001-implementation/test-website-final-raw-attempt.log` | 6688 | `7a14364b588d7029720d636c512eee8eeb89265b0b08346f670ae7ae93aeff30` |
| `evidence/redesign/2026-10-07/R1-001-implementation/test-website-final.log` | 5774 | `86ad5c0d74078d2e0db845f7dc4f9b7645b8e23d9f8ce2b4795eb0993ddaf50c` |
| `evidence/redesign/2026-10-07/R1-001-implementation/test-website.log` | 5762 | `19e819ca683cf3ffc5b6f30270063f5c1b504cb1996cafe5be52dc62c9a7d79a` |
| `evidence/redesign/2026-10-07/R1-001-implementation/typecheck-final-raw-attempt.log` | 362 | `b9a3ff9c22c6b2b2c49492e88a2a7ccb94cda7221285b3289aaeffc650636a7d` |
| `evidence/redesign/2026-10-07/R1-001-implementation/typecheck-final.log` | 0 | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `evidence/redesign/2026-10-07/R1-001-implementation/typecheck.log` | 0 | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `evidence/redesign/2026-10-07/R1-002-D1/identity-receipt/test-after-scope-narrowing.log` | 3112 | `305b9ad89753a8f9c8a76d75dfc2eb341b167a3bf6359102bfa22600cd71f775` |
| `evidence/redesign/2026-10-07/R1-002-D1/identity-receipt/test-final.log` | 2861 | `926a8818f576f9f9fcc1924880f535818fe1081ec75c202ee9c3e99d07a11ad9` |
| `evidence/redesign/2026-10-07/R1-002-D1/identity-receipt/test-first.log` | 2860 | `c9ac2ee5ec6c291fe44644f0f6df416c23ed829dcd1861ee2942b8fa212dfab1` |
| `evidence/redesign/2026-10-07/R1-002-D1/lifecycle-harness/lifecycle-tests-context-review.log` | 4145 | `21eccc5d1f5fbe5fa924a5f6f6d0dc89eecc34e1b2c51c19209e2e383177bac0` |
| `evidence/redesign/2026-10-07/R1-002-D1/lifecycle-harness/lifecycle-tests-final.log` | 4111 | `12cceb8e8108c1b2c0e8abc6fbbbbe16102e896f128d11cb9d8a2ce048c3825a` |
| `evidence/redesign/2026-10-07/R1-002-D1/lifecycle-harness/probe-first-attempt.log` | 737 | `d3bdb2d562e997be6116171c29ad365f59a967fdf4fabb55f3bab5fb0cea7db4` |
| `evidence/redesign/2026-10-07/R1-002-D1/lifecycle-harness/syntax-context-review.log` | 0 | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `evidence/redesign/2026-10-07/R1-002-D1/lifecycle-harness/syntax-final.log` | 0 | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `evidence/redesign/2026-10-07/R1-002-preparation/command-1.log` | 0 | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `evidence/redesign/2026-10-07/R1-002-preparation/command-2.log` | 1633 | `b64a784a107eeaf6a78d20100801a191d0aa2e7644383e15841d7faa0372eca4` |
| `evidence/redesign/2026-10-07/R1-002-preparation/command-3.log` | 2947 | `7fd2a823be3abad6732335884c26bfb9c3d3c2c13f9ea4550b4218f18d466b9b` |
| `evidence/redesign/2026-10-07/R1-002-preparation/command-4.log` | 2088 | `1aa38fd53ed5cfe7afacd18b1d98b729965f8fe4c556fde6c7c99ef508a19cf1` |
| `evidence/redesign/2026-10-07/R1-002-preparation/final-command-1.log` | 0 | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `evidence/redesign/2026-10-07/R1-002-preparation/final-command-2.log` | 2328 | `5a2b9bc461ac3bf1c5715d035ac5924d37b38d0e7646eb8979385ed101f1e25c` |
| `evidence/redesign/2026-10-07/R1-002-preparation/final-command-3.log` | 2947 | `52c281734a739ccb7fef86884f954da81673122d773ddb05a45a5a237aaeed8a` |
| `evidence/redesign/2026-10-07/R1-002-preparation/final-command-4.log` | 4956 | `177f09ad2e00eec7cc4d9f9697bcdc80f0ab4e5685db111e529484f726266f00` |
| `evidence/redesign/2026-10-07/R1-002-preparation/review-command-1.log` | 0 | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `evidence/redesign/2026-10-07/R1-002-preparation/review-command-2.log` | 2082 | `19f86db2fd187a6609d5bd62e2c9eda0da942dbeb5d3a491a33210c8caa7a069` |
| `evidence/redesign/2026-10-07/R1-002-preparation/review-command-3.log` | 2947 | `1e8a835b2de408032c6200608a85c970b988623ba5bf9454a66259796e45756d` |
| `evidence/redesign/2026-10-07/R1-002-preparation/review-command-4.log` | 4956 | `fcfa2747306298ef5ac89db2076b8565b6ad49c55f53c72bc5737ab36639899d` |
| `evidence/redesign/2026-10-08/R1-002/gateway/gateway-package.log` | 151859 | `44e3d130bc76806804a11bd941ccfb5494e0a0a0ae93412a3c395d76aaadb3e7` |
| `evidence/redesign/2026-10-08/R1-002/gateway/iam-service-package.log` | 83957 | `642118b32b7aa3beea937d9dcb78156d5874d9ebe8f2a7325d73d0c6bb5e3819` |
| `evidence/redesign/2026-10-08/R1-002/gateway/jwk-source-test.log` | 2123 | `6438b67d3a2656a7a25576a1eb100174204b14706e1cfc0798be5aa5638288fc` |
| `evidence/redesign/2026-10-08/R1-002/gateway/learner-service-package.log` | 7513 | `b6d1bf9cb1dc163c813b3fb9f3e02d51dbbb0f55971eead19c2e4eb567a19287` |
| `evidence/redesign/2026-10-08/R1-002/runtime/business-tests-final.log` | 918 | `2ed73d968ba1df6a0ba1f940b2be25c2488bd2692bd1694de4b9d9ea59eebf68` |
| `evidence/redesign/2026-10-08/R1-002/runtime/business-tests-grant-literals.log` | 1123 | `30a0e920d0d13b90ccd8452f8c793f2f4d38a8729210e816af835fe3f37b4def` |
| `evidence/redesign/2026-10-08/R1-002/runtime/business-tests-jdbc.log` | 913 | `117f87752ff0cd6d56f6eeca111440cee1c46909c914fd012c5a042e09e3ded9` |
| `evidence/redesign/2026-10-08/R1-002/runtime/tool-tests-current.log` | 5823 | `d41f1a0c9b2443a4d700d891fb13c5ea635da4aeb72a1f700f109ee07de2a79e` |
| `evidence/redesign/2026-10-08/R1-002/runtime/tool-tests-final.log` | 5621 | `2fbc33721f2c4bd60e6808d8fc4105bdd8546f800c51ed8744f133d3ec1005c1` |
| `evidence/redesign/2026-10-08/R1-002/runtime/tool-tests.log` | 14000 | `04d3aa33af540d81a9e8fd19f0f6833de371f600446b33879d69742d583505d0` |
