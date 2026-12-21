# 하루킷 harukit — 하루의 잔머리를 도구로 만듭니다

돈·일정·일상·게임까지 24가지 도구(생활 도구 20종 + LIVE 웹게임 4종: 오목·장기·체스·레이싱)와 아이디어 Lab을 갖춘 무료 정적 웹사이트입니다.
프레임워크도, 외부 CDN·스크립트도 없이 순수 HTML/CSS/JS로 동작하며, 입력값은 서버로 보내지 않고 브라우저의 `localStorage`에만 저장됩니다.

- 운영 도메인: https://harukit.kr
- 문의: hello@harukit.kr

## 구조

```
├── index.html                  메인 허브 (히어로·검색·카테고리·벤토 그리드·신뢰·FAQ)
├── about.html / privacy.html / terms.html / contact.html / 404.html
├── robots.txt / sitemap.xml
├── assets/
│   ├── css/  base.css · home.css · landing.css
│   ├── js/   base.js (테마 · 피클 프롬프트 모달 · 복사)
│   ├── fonts/ Inter-Variable.ttf · NotoSansKR-Variable.ttf
│   ├── img/  og-cover.png (1200×630)
│   └── favicon.svg
└── tools/
    ├── subscription-radar/   LIVE 도구 (index.html + app.css + app.js)
    ├── life-receipt/         LIVE 도구 (index.html + app.css + app.js)
    ├── contract-shield/      LIVE 도구 (index.html + app.css + app.js)
    ├── omok/                 LIVE 웹게임 — 오목 대전 (단일 index.html)
    ├── janggi/               LIVE 웹게임 — 장기 대전 (단일 index.html)
    ├── chess/                LIVE 웹게임 — 체스 대전 (단일 index.html)
    ├── racing/               LIVE 웹게임 — 네온 선셋 드리프트 레이싱 (단일 index.html)
    └── <17개 slug>/index.html 가이드 랜딩
```

## 배포

정적 사이트 그대로 배포하면 됩니다 (루트 디렉터리 = 이 폴더).
커스텀 도메인 `harukit.kr`이 모든 canonical · `og:url` · `sitemap.xml` · `robots.txt`에 반영되어 있습니다.

## 애드센스 슬롯 교체

페이지마다 고정 높이로 자리를 잡아 둔 `.ad-slot` 박스를 아래처럼 `<ins class="adsbygoogle">` 코드로 교체합니다.

```html
<ins class="adsbygoogle" style="display:block" data-ad-client="ca-pub-XXXXXXXXXXXXXXXX"
     data-ad-slot="YYYYYYYYYY" data-ad-format="horizontal" data-full-width-responsive="true"></ins>
<script>(adsbygoogle = window.adsbygoogle || []).push({});</script>
```

슬롯: `home-top`, `home-bottom`, `radar-mid`, `receipt-mid`, `shield-mid`, `guide-<slug>`(10개)
승인 후 루트에 `ads.txt`를 추가합니다.

## 라이선스

© 2026 harukit. All rights reserved.
