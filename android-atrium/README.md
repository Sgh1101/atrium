# 아트리움 안드로이드 껍데기

Capacitor 7 웹뷰. 기존 허브 앱(`xyz.chattttt.app`)과 같은 방식으로 웹 주소를 띄운다. 패키지 이름은 새로 만든 `xyz.atrium.app`. 기존 앱은 건드리지 않는다.

## 빌드(디버그 APK, 파일로만 전달)

```bash
cd android-atrium
npm install
ATRIUM_URL=https://<아트리움 주소> npm run sync   # 주소 없이 하면 안내 화면
npx cap add android                                 # android/ 폴더가 없을 때 한 번
cd android && ./gradlew assembleDebug
# 결과: android/app/build/outputs/apk/debug/app-debug.apk
```

- APK 는 어디에도 올리지 않는다(스토어 등록 없음). 파일로만 전달.
- 서명 키·비밀값은 저장소에 넣지 않는다. 지금은 디버그 서명만 쓴다.

## 패스키(웹뷰)

웹뷰 안에서 패스키를 쓰려면 아트리움 웹 주소에 `/.well-known/assetlinks.json` 이 있어야 하고, 그 안에 `xyz.atrium.app` 과 서명 인증서 SHA-256 지문이 맞아야 한다. 배포 주소가 정해지기 전에는 확인할 수 없다. 안 되면 일단 브라우저에서 로그인한다.
