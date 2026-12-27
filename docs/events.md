# 이벤트 가이드

이 문서는 `soop-chat` 사용자가 어떤 이벤트를 선택하고 어떻게 해석해야 하는지 설명합니다. 이벤트명·opcode·provenance는 [`EVENT_CATALOG`](../src/events.ts), 정확한 필드·타입·판별 union은 같은 파일의 TypeScript 타입과 JSDoc이 Source of Truth입니다.

Markdown에 필드 사전을 복제하지 않습니다. 아래에는 발생 상황, 중요한 caveat와 아직 확정되지 않은 의미만 둡니다. 표본 수·플레이어 빌드·반례와 조사 과정은 저장소의 [research 문서](https://github.com/joyfuI/soop-chat/blob/main/docs/research/protocol-evidence.md)에 보존합니다.

## 자주 사용하는 이벤트

| 이벤트 | 데이터 타입 | 사용할 때 | 중요한 주의사항 |
|---|---|---|---|
| `chatMessage` | `ChatMessageData` | 일반 채팅 메시지 | `senderStatus`의 권한은 서로 독립적 |
| `chatUser` | `ChatUserData` | 사용자 입장·퇴장 | 입장은 여러 사용자의 batch일 수 있음 |
| `sendBalloon` | `BalloonData` | 별풍선 후원 | `fanOrder`는 고유 ID나 정렬 키가 아님 |
| `followItem` | `FollowItemData` | 구독 세리머니 | 결제나 신규 구독 발생 이벤트가 아님 |
| `sendSubscription` | `GiftSubscriptionData` | 수신자별 구독 선물 | 전체 선물 개수를 뜻하지 않음 |
| `mission` | `MissionData` | 도전·대결미션 | `missionKind`와 `action`으로 먼저 분기 |
| `closeBroad` | `FieldEventData` | 명시적 방송 종료 | listener가 연결을 중단하지 않으면 `ended`가 발생하고 재연결하지 않음 |

```ts
chat.on("chatMessage", ({ data }) => {
  console.log(data.senderNickname, data.message);
});

chat.on("sendBalloon", ({ data }) => {
  console.log(data.senderNickname, data.count);
});
```

연결 상태, 재연결과 오류 이벤트는 README의 [연결과 오류 처리](../README.md#연결과-오류-처리)를 참고하세요.

## 공통 이벤트 계약

알려진 프로토콜 이벤트는 `KnownSoopEvent`, 미래 opcode는 `UnknownSoopEvent`입니다. 모든 이벤트는 `type`, `opcode`, `receivedAt`, 원본 `raw`와 이벤트별 `data`를 제공합니다.

- `raw: RawPacket`은 header 정보, 원본 payload byte, UTF-8 text와 분리된 field를 보존합니다.
- 의미를 확정하지 못한 known opcode는 `data: FieldEventData`로 원본 field만 제공합니다.
- 내부 schema가 안정되지 않은 JSON은 `JsonObjectData`의 원본 객체로 제공합니다.
- 카탈로그에 없는 opcode는 `unknown` 이벤트로 손실 없이 전달합니다.

`raw`와 미해석 field에는 사용자 ID·닉네임·메시지 등 개인정보가 있을 수 있습니다. 명시적인 보관 정책 없이 로그나 파일에 저장하지 마세요.

## 사용자 상태

원본 사용자 flag가 있는 이벤트는 `UserStatus`를 함께 제공합니다. 정확한 비트와 필드 목록은 타입 정의가 기준입니다.

- 권한 bit는 동시에 설정될 수 있으므로 사용자를 하나의 역할로 축약하지 않습니다.
- `followerTier`는 사용자 구독 상태이지 일반 방송의 접근 권한 판정값이 아닙니다.
- 퇴장 `chatUser.userStatus`에는 최신 상태 bit가 생략될 수 있으므로 상태 변경이나 최신 snapshot으로 사용하지 않습니다.
- 서버 사용자 ID의 숫자 접미사는 발생 조건과 동일성 규칙이 미확인입니다. 접미사를 제거하거나 같은 사용자로 합치지 마세요.

## 근거 수준

- `observed`: 실방송 packet에서 직접 확인
- `player`: 조사 당시 공식 플레이어 코드에서 확인. 실방송에서 수신했지만 화면 동작까지 대조하지 못한 `confettiEffect`와 `subtitleV3`도 포함합니다.
- `reference`: 참고 구현에서만 확인
- `runtime`: 카탈로그에 없는 opcode의 문서상 fallback 표시

`EventProvenance` 타입에는 카탈로그 값인 `observed`, `player`, `reference`만 포함됩니다. provenance는 필드 정확성의 등급이 아니라 이벤트 정의를 뒷받침하는 근거 출처입니다.

## 이벤트별 의미와 주의사항

### 채팅과 사용자

`chatMessage`는 일반 채팅이며 타입은 `ChatMessageData`입니다. `messageType`과 `chatLanguage`는 열거 의미를 확정하지 않은 원본 숫자입니다.

`chatUser`는 `action`으로 입장과 퇴장을 구분합니다. 입장일 때는 `users` 배열 전체를 처리하세요. 퇴장의 `quitFlag === 1`만 일반 퇴장이며 그 밖의 값은 `isKicked=true`입니다. 다른 사용자의 강퇴는 이 이벤트, 현재 클라이언트 자신의 강퇴는 `quitChannel`에서 확인합니다. `etcInfo`의 의미는 확정하지 않았습니다.

`managerChat`, `directChat`, `ogqEmoticon`은 일반 채팅과 별도 이벤트입니다. 모든 채팅을 받으려면 필요한 종류를 각각 구독하거나 공통 `event` 스트림에서 분기하세요.

### 열혈팬

- `UserStatus.isTopFan`은 누적 열혈팬 비트입니다. 월간 열혈팬 순위는 `chatMessage`, `ogqEmoticon`, `setUserFlag`, `joinChannel`의 해당 사용자 상태 또는 `chuserExtend`의 사용자별 `monthlyTopFan`에서 읽을 수 있습니다. 두 자격은 동시에 성립할 수 있습니다.
- `monthlyTopFan`은 패킷에 담긴 월·순위입니다. 월이 바뀐 뒤에도 이전 달 순위가 올 수 있고, 값이 생략되면 월간 자격을 판정할 수 없습니다. 라이브 배지를 재현할 때는 순위가 1~20위이고 집계 월이 수신 시점의 월(KST)과 같은지 확인하세요. 다시보기 채팅은 녹화된 순위만으로 월간 배지를 표시할 수 있습니다.
- `setUserFlag`는 복합 플래그가 그대로인 경우에도 새 월간 순위를 전달하며, `previousUserStatus`에는 이전 월간 순위가 없습니다.
- `topFanRank`는 채팅창에 표시하는 열혈팬 상위 랭킹 미리보기를 갱신합니다. 공식 플레이어는 상위 3명을 표시하며 전체 순위는 별도로 조회합니다.
- `setTopFan`은 누적·월간 순위의 변경을 알립니다. 순위권 이탈이나 안내 배너가 표시되지 않는 순위 변경도 포함합니다. 실제 표시 여부는 플레이어가 순위 변동과 채팅창 상태를 보고 결정합니다.

### 후원

`sendBalloon`은 별풍선 후원이며 타입은 `BalloonData`입니다.

- `fanOrder`는 중복·건너뜀·수신 순서 역전이 있을 수 있습니다. 고유 ID, 정렬 또는 중복 제거에 사용하지 마세요.
- `isDefault=false`만으로 시그니처 풍선이라고 판단하지 마세요. 라이브러리가 제공하는 `isSignatureBalloon`을 사용하세요.
- `isDefault`와 `isSignatureBalloon`이 모두 거짓인 표본에는 스타즈 별풍선과 카테고리별 이미지가 모두 있었습니다. 이미지 종류를 개수나 두 flag만으로 판정할 수 없습니다.
- `ttsData`의 유무·차이·일치만으로 목소리 종류, 메시지 존재 또는 실제 음성 재생 여부를 판정하지 마세요.

`sendFanLetter`와 `sendFanLetterSub`는 공식 opcode 이름을 유지하지만 현재 제품에서는 스티커 후원으로 표시됩니다. `supporterOrder > 0`은 신규 서포터 가입과 함께 올 수 있지만 순번을 이벤트 ID로 사용하지 마세요.

`adconEffect`의 `isSubRoom`은 플레이어의 서브 채널 flag이며 구독플러스 방 여부가 아닙니다. `stationAdcon`의 발신자 ID와 닉네임은 빈 문자열일 수 있으며 플레이어도 제목으로 대체하지 않습니다. `videoBalloon`은 후원 사실을 나타낼 뿐 영상의 재생 여부나 시점을 뜻하지 않습니다.

`vodBalloon`은 VOD에서 받은 별풍선을 라이브 채팅에 합계로 알립니다. 수집에서는 후원자가 라이브 채팅에 입장할 때 함께 수신된 사례가 확인됐습니다. `receivedAt`은 알림 수신 시각이며 패킷에는 후원 시각이 없습니다.

`vodAdcon`은 VOD에서 받은 애드벌룬을 알립니다. `stationAdcon`과 데이터 구조가 같으므로 출처를 구분할 때는 이벤트 이름을 사용하세요.

후원 이벤트에서 플레이어가 생성하는 지역화 문구나 화면 상태를 별도 데이터로 추론하지 마세요.

### 구독과 선물

`followItem`과 `followItemEffect`는 구독자가 방송 입장 뒤 보내는 세리머니입니다. 결제 시각, 신규·재구독 여부 또는 구독 상태 변경을 판정하지 마세요. `followItemEffect.month`는 화면 문구와 개월별 이미지의 연속 구독 개월이고 `subscriptionProduct.month`는 상품 기간이므로 서로 바꾸어 쓰지 않습니다.

`subscriptionProduct`는 공식 상품표에 연결한 메타데이터이며 일치하지 않으면 `null`입니다. 내부 `isGift`, `isCeremony`, `isTrial` flag 하나만으로 현재 이벤트의 취득 경로나 상태 변경을 판정하지 마세요. 원본 `itemType`은 항상 보존됩니다.

`sendSubscription`, `sendQuickView`, `ogqEmoticonGift`, `copySendSub`는 수신자별 이벤트입니다. 같은 발신자와 수신자에게 같은 내용이 반복돼도 별도 선물일 수 있으므로 묶거나 중복 제거하지 않습니다. `ogqEmoticonGift`에는 전체 선물 개수나 묶음 식별자가 없으므로 같은 상품의 연속 이벤트를 한 번의 묶음 선물로 추론하지 마세요. `copySendSub`는 선물 수령 알림이고, `copySendQuick`은 field 의미가 확인되지 않아 원본만 제공합니다.

`subRandomCeremony`와 `quickRandomCeremony`는 랜덤 선물의 발신자와 전체 개수를 알립니다. 수신자 목록이나 개별 지급 이벤트를 연결하는 key가 없으므로 `sendSubscription`, `sendQuickView`, `copySendSub`와 합산하거나 같은 선물로 묶지 마세요.

`subRandomCeremony.rank`가 양수이면 공식 UI는 같은 순위의 구독 선물 랭킹 안내를 추가로 표시하고, `-1`이면 표시하지 않습니다. 같은 발신자의 값도 이벤트마다 달라질 수 있으므로 사용자 속성이나 이벤트 ID로 사용하지 말고, 확인되지 않은 집계 기간과 산정 방식을 추론하지 마세요.

### 미션

`mission`은 `MissionData` 판별 union입니다. 먼저 `missionKind`가 `challenge`, `battle`, `unknown` 중 무엇인지 확인하고, 이어서 `action`이 `gift`, `notice`, `settle` 중 무엇인지 분기하세요. 미확인 원본 JSON은 `payload`에 보존됩니다.

| 원본 `type` | `missionKind` | `action` |
|---|---|---|
| `CHALLENGE_GIFT` | `challenge` | `gift` |
| `CHALLENGE_NOTICE` | `challenge` | `notice` |
| `CHALLENGE_SETTLE` | `challenge` | `settle` |
| `GIFT` | `battle` | `gift` |
| `NOTICE` | `battle` | `notice` |
| `SETTLE` | `battle` | `settle` |
| 그 밖의 값 | `unknown` | `unknown` |

`missionKey`는 같은 미션의 후원·결과·정산을 연결하지만, 개별 알림의 `uuid`는 서로 다를 수 있습니다. 앞선 후원 이벤트를 받지 못한 채 결과나 정산만 받을 수도 있습니다.

- `gift`는 후원 알림이지 수락·시작 완료를 뜻하지 않습니다.
- 결과가 오지 않았다고 거절이나 timeout을 합성하지 마세요.
- 대결미션 `draw=true`이면 무승부입니다.
- `settleCount`는 이 채널에서 본 `giftCount` 합계와 다를 수 있습니다.
- 하나의 도전미션 정산에 같은 `uuid`를 가진 `missionSettle`이 여러 번 올 수 있습니다. `mission`의 `settle`보다 먼저 올 수도 있습니다. 수신 순서와 관계없이 각 패킷의 `participants`를 모두 처리하세요.
- `missionSettle.fanOrder`는 참여자의 `becameFanClub`이 참일 때만 가입 순번으로 사용합니다.

### 상태와 moderation

`sendAdminNotice`는 운영자 공지 본문만 제공합니다. 화면의 “SOOP 안내” 제목은 플레이어가 생성하므로 데이터에 합성하지 않습니다.

`closeBroad`는 명시적 방송 종료이며 이어지는 `ended`의 사유는 `offline`입니다. 본인 강퇴를 나타내는 `quitChannel`의 유형 1~5도 연결을 종료하며 `ended`에 `restricted`와 `kicked`를 전달합니다. 두 경우 모두 자동 재연결을 중단합니다. listener가 연결을 변경하는 경우의 이벤트 순서는 [프로토콜 계약](https://github.com/joyfuI/soop-chat/blob/main/docs/protocol.md#종료와-reconnect)을 참고하세요. `setBjStat.status`는 방송 중에도 올 수 있는 미확인 원본 숫자이므로 종료·대기·화면 상태로 해석하지 마세요.

`setDumb`는 채팅금지 대상, 초 단위 지속 시간, 누적 횟수와 명령 주체를 제공합니다. 화면 문구는 플레이어가 생성하므로 이벤트 데이터로 합성하지 않습니다.

`kickMsgState`는 강퇴 안내 숨김 설정입니다. 같은 값이 반복될 수 있으므로 수신 횟수로 설정 변경이나 강퇴 횟수를 세지 마세요.

`setSubBj.hidden`은 매니저 지정·해임 안내를 숨기는 값이지 사용자, badge 또는 권한을 숨기는 값이 아닙니다. `isManager`와 `isFixedManager`도 독립적으로 다룹니다.

`iceModeEx`는 채팅창 얼음 여부와 허용 역할·제한 수치를 제공합니다. 제한 수치만 바뀔 수 있으므로 얼음 여부와 조건 변경을 구분하고, 방송 종료나 대기 상태로 해석하지 마세요. 구형 `iceMode`는 원본 field만 제공합니다.

`notifyPoll.pollState`의 `started`는 투표 시작, `counting`은 투표 마감 후 집계 중, `closed`는 결과 공개, `hidden`은 투표 UI 제거를 뜻합니다. 그 밖의 조합은 `unknown`으로 전달하며, 원본 값은 `data.status`와 `data.show`에서 확인할 수 있습니다. 질문, 선택지와 득표수는 패킷에 없습니다.

`banWord`는 목록과 대체 문자열을 제공하지만 공백·대소문자·정확 일치 규칙은 확정하지 않았습니다.

### 사용자 메타데이터와 미디어

`chuserExtend`는 입장 시점의 확장 메타데이터 batch입니다. `users` 배열 전체를 처리하고, 입장 이후의 구독 상태는 해당 변경 이벤트에서 확인하세요. 구독·퍼스널콘 숫자가 누락되거나 잘못되면 `null`을 제공하고, 서버의 `-1`은 원본 값으로 유지합니다.

`ogqEmoticon`은 OGQ 이미지 단독 또는 이미지와 `message`가 함께 있는 채팅입니다. `message`에는 플레이어가 이미지로 변환하는 `/이모티콘이름/` 형식의 일반 이모티콘도 들어올 수 있으므로 항상 literal text라고 가정하지 마세요. 같은 발신자와 이미지가 반복돼도 각각 별도 채팅이므로 중복 제거하지 않습니다. `extension="png"`만으로 정지 이미지라고 판단하지 마세요. 공식 플레이어는 애니메이션 설정이 켜진 비-Chromecast 환경에서 `animation="1"`일 때 WebP를 요청하고, 그 밖에는 PNG를 사용합니다. 알려지지 않은 `animation` 값은 추측하지 않습니다.

`emoticonTicket`은 공식 플레이어 enum에 없는 접속 초기 원본 필드입니다. 이름으로 이용권 상태나 화면 동작을 추론하지 마세요.

`itemDrops`는 드롭스 추첨 완료 알림입니다. 공식 라이브 플레이어는 드롭스 이름과 선택적으로 이미지를 표시합니다. 당첨자와 보상 지급 상태는 패킷에 들어 있지 않습니다.

`confettiEffect`(`0151`)는 꽃가루·폭죽 효과 요청입니다. 구형 `confetti`(`0138`)와 같은 `ConfettiData`를 사용합니다. 별풍선 후원과 함께 올 수 있으며 플레이어 상태에 따라 효과가 표시되지 않을 수 있습니다. 후원 횟수는 `sendBalloon`에서 집계하세요.

`adInBroadJson`, `liveCaption`, `subtitleV2`, `subtitleV3`는 검증한 JSON 객체를 `data.payload`에 보존합니다. 내부 필드의 존재 여부와 타입을 직접 확인하세요. 시상식의 `subtitleV3`는 `message`가 비어 있어도 별도 수상 연출 정보를 담을 수 있습니다.

정확한 데이터 shape는 [`src/events.ts`](../src/events.ts)의 해당 타입을 참고하세요.

## 전체 이벤트 색인

이 색인은 `EVENT_CATALOG`와 decoder 결과를 테스트에서 자동 대조합니다. `fields`는 미해석 원본 field, `object`는 typed data, `JSON`은 검증한 원본 JSON 객체를 뜻합니다.

| Opcode | Event type | 의미 | `data` | 근거 |
|---|---|---|---|---|
| `0000` | `keepAlive` | 연결 유지 | fields | observed |
| `0001` | `login` | 로그인 연결 수립 | object | observed |
| `0002` | `joinChannel` | 채팅 채널 입장 | object | observed |
| `0003` | `quitChannel` | 채팅 채널 퇴장 | object | player |
| `0004` | `chatUser` | 채팅 사용자 입장·퇴장 | object | observed |
| `0005` | `chatMessage` | 일반 채팅 메시지 | object | observed |
| `0006` | `setChannelName` | 채널 이름 설정 | fields | reference |
| `0007` | `setBjStat` | 방송인 상태 설정 | object | observed |
| `0008` | `setDumb` | 채팅 음소거 설정 | object | observed |
| `0009` | `directChat` | 귓속말 | object | player |
| `0010` | `notice` | 공지 | fields | reference |
| `0011` | `kick` | 사용자 강제 퇴장 | fields | reference |
| `0012` | `setUserFlag` | 사용자 플래그 설정 | object | observed |
| `0013` | `setSubBj` | 매니저 상태 설정 | object | observed |
| `0014` | `setNickname` | 닉네임 설정 | object | observed |
| `0015` | `serverStat` | 서버 상태 | fields | reference |
| `0016` | `unused16` | 미사용 | fields | reference |
| `0017` | `clubColor` | 클럽 색상 | fields | reference |
| `0018` | `sendBalloon` | 별풍선 후원 | object | observed |
| `0019` | `iceMode` | 아이스 모드 | fields | observed |
| `0020` | `sendFanLetter` | 스티커 전송 | object | observed |
| `0021` | `iceModeEx` | 확장 아이스 모드 | object | observed |
| `0022` | `getIceModeRelay` | 아이스 모드 릴레이 조회 | fields | reference |
| `0023` | `slowMode` | 슬로우 모드 | object | player |
| `0024` | `reloadBurnLevel` | 번 레벨 갱신 | fields | reference |
| `0025` | `blindKick` | 블라인드 강제 퇴장 | fields | reference |
| `0026` | `managerChat` | 매니저 채팅 | object | player |
| `0027` | `appendData` | 추가 데이터 | fields | reference |
| `0028` | `baseballEvent` | 야구 이벤트 | fields | reference |
| `0029` | `paidItem` | 유료 아이템 | fields | reference |
| `0030` | `topFan` | 열혈팬 | fields | reference |
| `0031` | `snsMessage` | SNS 메시지 | fields | reference |
| `0032` | `snsMode` | SNS 모드 | fields | reference |
| `0033` | `sendBalloonSub` | 별풍선 후원(서브 채널) | object | player |
| `0034` | `sendFanLetterSub` | 스티커 전송(서브 채널) | object | player |
| `0035` | `topFanSub` | 열혈팬(서브 채널) | fields | reference |
| `0036` | `bjStickerItem` | 방송인 스티커 아이템 | fields | reference |
| `0037` | `chocolate` | 초콜릿 | object | player |
| `0038` | `chocolateSub` | 초콜릿(서브 채널) | object | player |
| `0039` | `topClan` | 상위 클랜 | fields | reference |
| `0040` | `topClanSub` | 상위 클랜(서브 채널) | fields | reference |
| `0041` | `superChat` | 슈퍼 채팅 | fields | reference |
| `0042` | `updateTicket` | 티켓 갱신 | fields | reference |
| `0043` | `notiGameRanker` | 게임 랭커 알림 | fields | reference |
| `0044` | `starCoin` | 스타코인 | fields | reference |
| `0045` | `sendQuickView` | 퀵뷰 선물 | object | observed |
| `0046` | `itemStatus` | 아이템 상태 | fields | reference |
| `0047` | `itemUsing` | 아이템 사용 중 | object | player |
| `0048` | `useQuickView` | 퀵뷰 사용 | fields | reference |
| `0050` | `notifyPoll` | 투표 알림 | object | observed |
| `0051` | `chatBlockMode` | 채팅 차단 모드 | fields | reference |
| `0052` | `bdmAddBlackInfo` | 블랙리스트 정보 추가 | fields | reference |
| `0053` | `setBroadInfo` | 방송 정보 설정 | fields | reference |
| `0054` | `banWord` | 금칙어 설정 | object | observed |
| `0058` | `sendAdminNotice` | 운영자 공지 | object | observed |
| `0065` | `freecatOwnerJoin` | Freecat 소유자 입장 | fields | player |
| `0070` | `buyGoods` | 상품 구매 | object | player |
| `0071` | `buyGoodsSub` | 상품 구매(서브 채널) | object | player |
| `0072` | `sendPromotion` | 프로모션 전송 | fields | reference |
| `0074` | `notifyVr` | VR 알림 | object | player |
| `0075` | `notifyMobBroadPause` | 모바일 방송 일시정지 알림 | object | player |
| `0076` | `kickAndCancel` | 강제 퇴장 및 취소 | object | player |
| `0077` | `kickUserList` | 강제 퇴장 사용자 목록 | object | player |
| `0078` | `adminChatUser` | 관리자 채팅 사용자 | object | player |
| `0079` | `cliDobaeInfo` | 도배 정보 | fields | reference |
| `0086` | `vodBalloon` | VOD 별풍선 | object | observed |
| `0087` | `adconEffect` | 애드벌룬 효과 | object | observed |
| `0088` | `closeBroad` | 방송 종료 | fields | observed |
| `0090` | `kickMsgState` | 강제 퇴장 메시지 상태 | object | observed |
| `0091` | `followItem` | 구독 세리머니 | object | observed |
| `0092` | `itemSellEffect` | 아이템 판매 효과 | object | player |
| `0093` | `followItemEffect` | 연속 구독 세리머니 | object | observed |
| `0094` | `translationState` | 번역 상태 | fields | observed |
| `0095` | `translation` | 번역 결과 | object | player |
| `0102` | `giftTicket` | 선물 티켓 | object | player |
| `0103` | `vodAdcon` | VOD 애드벌룬 | object | observed |
| `0104` | `bjNotice` | 방송인 공지 | object | observed |
| `0105` | `videoBalloon` | 영상풍선 후원 | object | observed |
| `0107` | `stationAdcon` | 스테이션 애드벌룬 | object | observed |
| `0108` | `sendSubscription` | 구독 선물 | object | observed |
| `0109` | `ogqEmoticon` | OGQ 이모티콘 채팅 | object | observed |
| `0110` | `emoticonTicket` | 이모티콘 티켓 | fields | observed |
| `0111` | `itemDrops` | 드롭스 추첨 완료 | object | player |
| `0117` | `videoBalloonLink` | 영상풍선 링크 | fields | reference |
| `0118` | `ogqEmoticonGift` | OGQ 이모티콘 선물 | object | observed |
| `0119` | `adInBroadJson` | 방송 중 광고 JSON | JSON | player |
| `0120` | `gemItemSend` | 젬 아이템 전송 | object | player |
| `0121` | `mission` | 도전미션 또는 대결미션 | object | observed |
| `0122` | `liveCaption` | 라이브 자막 | JSON | player |
| `0125` | `missionSettle` | 도전미션 정산 | object | observed |
| `0126` | `setAdminFlag` | 관리자 플래그 설정 | object | player |
| `0127` | `chuserExtend` | 사용자 확장 메타데이터 | object | observed |
| `0128` | `adminChuserExtend` | 관리자용 채팅 사용자 확장 정보 | fields | reference |
| `0130` | `subscriptionCeremonyButton` | 구독 세리머니 버튼 | object | player |
| `0131` | `savvyNotice` | Savvy 알림 | object | player |
| `0136` | `globalSubtitle` | 전역 자막 | object | player |
| `0137` | `userLanguageSet` | 사용자 언어 설정 | fields | player |
| `0138` | `confetti` | 꽃가루 효과 | object | player |
| `0139` | `subtitleV2` | 라이브 자막 v2 | JSON | player |
| `0140` | `cheerTeamChange` | 응원팀 변경 | object | player |
| `0141` | `nightbotTimeout` | Nightbot 타임아웃 | object | player |
| `0142` | `subRandomCeremony` | 랜덤 구독 선물 알림 | object | observed |
| `0143` | `quickRandomCeremony` | 랜덤 퀵뷰 선물 알림 | object | observed |
| `0144` | `copySendSub` | 구독 선물 수령 알림 | object | player |
| `0145` | `copySendQuick` | 퀵뷰 복사 알림 원본 | fields | player |
| `0147` | `topFanRank` | 열혈팬 랭킹 미리보기 갱신 | object | observed |
| `0148` | `setTopFan` | 누적·월간 열혈팬 순위 변경 | object | observed |
| `0151` | `confettiEffect` | 꽃가루·폭죽 효과 요청 | object | player |
| `0152` | `subtitleV3` | 라이브 자막 v3 | JSON | player |
| future | `unknown` | 카탈로그에 없는 네 자리 opcode | fields | runtime |
