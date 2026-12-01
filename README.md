# Chiz

Chiz, arkadaşlarınla sesli odalarda buluşmanı sağlayan bir web ve Windows masaüstü uygulamasıdır. Oda sohbeti ve bağlantı sinyalleşmesi Node.js sunucusundan, ses ve canlı yayın aktarımı WebRTC'den geçer. Masaüstü istemcisi Electron ile çalışır.

## İçindekiler

- [Özellikler](#özellikler)
- [Nasıl çalışır](#nasıl-çalışır)
- [Gereksinimler](#gereksinimler)
- [Yerelde çalıştırma](#yerelde-çalıştırma)
- [Yapılandırma](#yapılandırma)
- [Ağ, HTTPS ve TURN](#ağ-https-ve-turn)
- [Verilerin saklanması ve sınırlar](#verilerin-saklanması-ve-sınırlar)
- [Testler](#testler)
- [Windows masaüstü paketi ve sürüm](#windows-masaüstü-paketi-ve-sürüm)
- [Proje yapısı](#proje-yapısı)
- [Lisans](#lisans)

## Özellikler

- **Ses odaları:** Oda listesi, üye ve konuşma göstergeleri, mikrofonu kapatma ve dinlemeyi kesme. Sunucuda Genel sohbet, Oyun sesi, Sessiz çalışma ve Film gecesi odaları tanımlıdır; kullanıcılar geçici odalar da oluşturabilir.
- **Oda sohbeti:** Mesaj gönderme, yanıtlama, silme, yazıyor göstergesi, geçmişte arama ve oda konuşma istatistikleri. Herkese açık oda geçmişi sunucuda en fazla 100 mesaj/oda ve 30 gün sınırıyla saklanır.
- **Arkadaşlar ve doğrudan mesajlar:** Chiz koduyla arkadaş ekleme, istekleri yönetme, çevrimiçi durumunu ve bulunduğu odayı görme, davet gönderme ve bire bir mesajlaşma. Doğrudan mesajlarda emoji tepkileri bulunur.
- **Grup aramaları:** 24 saat geçerli, tahmin edilmesi güç davet bağlantılarıyla en fazla 8 kişilik özel WebRTC araması. Bağlantıya sahip olan herkes katılabilir.
- **Güvenlik araçları:** Kullanıcıyı bu cihazda engelleme, oda mesajı/kullanıcısı raporlama ve özel oda oluşturucusunun katılımcı çıkarabilmesi.
- **Mobil ve PWA:** Mobil uyumlu arayüz ve HTTPS/localhost üzerinde yüklenebilir uygulama kabuğu. Çevrimdışıyken arayüz açılabilir; sohbet ve aramalar için ağ bağlantısı gerekir.
- **Bağlantı durumu:** Sunucu/ağ durumunu görünür kılma, WebSocket yeniden bağlanması ve WebRTC ICE bağlantısını yeniden başlatma denemeleri.
- **Ses ve cihaz ayarları:** Mikrofon ve hoparlör seçimi, ses düzeyi, kişi bazında ses ayarı, yankı/gürültü engelleme, gürültü kapısı, alçak kesme, RNNoise ve GTCRN filtreleri, müzik modu, bas-konuş ve AFK mikrofon kapatma.
- **Kamera ve ekran paylaşımı:** Kamera veya ekran yayını, yayın kalitesi ayarları ve yerel/uzak yayınları görüntüleme. Yayınlar tam ekrana alınabilir; `Escape` ile çıkılır. Electron'da kaynak seçici ve yerel önizlemeyi ekran yakalamasından ayıran korumalı pencere kullanılır.
- **Profil ve görünüm:** Durum, profil rengi, fotoğraf, banner ve unvan; tema, vurgu rengi, arka plan, isim ve konuşma halkası stilleri.
- **Bildirimler ve masaüstü deneyimi:** Katılma/ayrılma bildirimleri, istemci destekliyorsa masaüstü bildirimleri ve Electron'da sistem tepsisi, açılışta başlatma ve güncelleme denetimi.

Özelliklerin bir kısmı tarayıcı ve işletim sistemi izinlerine veya Electron masaüstü istemcisine bağlıdır.

## Nasıl çalışır

1. `server.js`, `public/` içindeki istemci dosyalarını HTTP üzerinden sunar ve WebSocket bağlantılarını yönetir.
2. İstemci WebSocket üzerinden oda durumunu, sohbeti, arkadaş etkinliklerini ve WebRTC bağlantısı için sinyalleşme iletilerini taşır.
3. Oda sesleri, kamera ve ekran akışları WebRTC ile eşler arasında aktarılır. Sunucu bağlantı kurulumuna aracılık eder; uygun bir doğrudan bağlantı kurulamayan ağlarda TURN aktarıcısı gerekebilir.
4. Herkese açık oda geçmişi ve raporlar Node sunucusunun veri dizinine JSON dosyaları olarak yazılır. Electron kabuğu (`main.js`), yapılandırılmış bir web sunucusunu açar. Yerel geliştirme seçeneği etkinleştirildiğinde aynı süreçte `server.js`'i başlatır.

Bu mimari merkezi bir medya sunucusu veya veritabanı kullanmaz; medya eşler arasıdır, metin ve sinyalleşme uygulama sunucusundan geçer.

## Gereksinimler

- Node.js ve npm (bağımlılıklar `package-lock.json` ile sabitlenmiştir).
- Tarayıcıda güncel WebRTC ve medya API'lerini destekleyen bir tarayıcı.
- Masaüstü geliştirme ve paketleme için Electron bağımlılıklarının kurulabilmesi; Windows kurulum paketi için Windows.
- Mikrofon, kamera ve ekran paylaşımı için işletim sistemi/tarayıcı izinleri.

## Yerelde çalıştırma

Depoyu klonladıktan sonra proje kökünde:

```sh
npm ci
npm start
```

Sunucu varsayılan olarak `http://localhost:3000` adresinde dinler. Windows'ta sunucu başlarken tarayıcıyı otomatik açar. Diğer sistemlerde bu adresi tarayıcıda açın. Portu değiştirmek için `PORT` ortam değişkenini kullanın.

### Yerel Electron geliştirmesi

Electron normalde `app-config.json` içindeki sunucu adresini açar; yerel Node sunucusunu kendiliğinden başlatmaz. Yerel sunucuyla Electron açmak için:

PowerShell:

```powershell
$env:CHIZ_LOCAL = "1"
npm run desktop
```

macOS/Linux kabuğu:

```sh
CHIZ_LOCAL=1 npm run desktop
```

`CHIZ_LOCAL=1` ayarlandığında Electron `server.js`'i başlatır ve `PORT` değerini kullanır. Yalnızca tarayıcıda yerel web sürümünü çalıştırmak için `npm start` yeterlidir.

## Yapılandırma

| Değişken / dosya | Kullanım |
| --- | --- |
| `PORT` | `server.js` için dinleme portu; varsayılan `3000`. |
| `CHIZ_URL` | Electron'un açacağı sunucu URL'si. `app-config.json` içindeki `serverUrl` değerini geçersiz kılar. |
| `CHIZ_LOCAL=1` | Electron'u yapılandırılmış uzak adres yerine yerel sunucuyla başlatır. |
| `ICE_SERVERS` | Sunucunun WebRTC istemcilerine ilettiği ICE sunucularının JSON dizisi; TURN eklemek için kullanılır. |
| `CHIZ_NO_BROWSER=1` | Windows'ta `npm start` sırasında tarayıcının otomatik açılmasını kapatır. |
| `CHIZ_DATA_DIR` | Arkadaş/istatistik, herkese açık sohbet geçmişi ve rapor dosyaları için veri dizini; varsayılan proje dizinidir. Kalıcılık için bu yolu sağlayıcının kalıcı diskine yönlendirin. |
| `app-config.json` | Masaüstü uygulamasının varsayılan `serverUrl` adresi. Kendi sunucunuza bağlanmak için bu adresi değiştirin veya `CHIZ_URL` kullanın. |

Örnek TURN ayarı (değerleri kendi TURN sağlayıcınızdan alın):

```powershell
$env:ICE_SERVERS = '[{"urls":"turn:turn.example.com:3478","username":"TURN_KULLANICISI","credential":"TURN_SIFRESI"}]'
npm start
```

TURN kimlik bilgilerini herkese açık depoya veya istemci koduna koymayın. `ICE_SERVERS` sunucu tarafında ayarlanır ve istemcilere iletilir; statik/uzun ömürlü kimlik bilgilerini bu şekilde dağıtmak onları gizli tutmaz.

## Ağ, HTTPS ve TURN

- Tarayıcıda mikrofon, kamera ve ekran yakalama izinleri güvenli bağlam gerektirir. `localhost` yerel geliştirme için kullanılabilir; ağ üzerinden veya internetten erişimde HTTPS kullanın.
- HTTPS ters vekil sunucusu WebSocket yükseltmesini de desteklemelidir; istemci HTTPS sayfasında `wss://`, HTTP sayfasında `ws://` bağlantısı açar.
- Varsayılan ICE yapılandırması STUN kullanır. Bazı NAT, güvenlik duvarı veya kurumsal ağlarda ses/yayın bağlantısı kurulamıyorsa TURN hizmeti kurup `ICE_SERVERS` ile yapılandırın.
- Render tanımı (`render.yaml`) Node web hizmeti için `npm install --omit=dev` ve `npm start` komutlarını belirtir. Bu dosya bir dağıtım tarifidir; tek başına çalışan veya kullanılabilir bir canlı dağıtımın varlığını doğrulamaz. Başka bir barındırma ortamında da Node sürecini ve WebSocket desteğini sağlamanız gerekir.
- Ağ kalitesi ve eş sayısı arttıkça eşler arası medya bağlantılarının bant genişliği/CPU maliyeti artar; grup aramaları 8 katılımcıyla sınırlıdır.

## Verilerin saklanması ve sınırlar

- Genel ve kullanıcıların oluşturduğu açık oda mesajları `chiz-chat.json` dosyasında oda başına son 100 mesaj ve 30 günle sınırlı tutulur. Bu odalar herkese açıktır; odaya katılabilen herkes geçmişi okuyabilir. İstemci ayrıca son 50 mesajı `localStorage`'da önbelleğe alır.
- Bire bir mesaj geçmişi sunucu belleğinde kalır; kalıcı dosyaya veya PWA önbelleğine yazılmaz. Özel grup çağrısı mesajları yalnızca çağrı süresince bellekte tutulur; davetler `chiz-groups.json` içinde en fazla 24 saat saklanan taşıyıcı sırlardır. Sunucu yeniden başlatılsa da bağlantı süresi dolana dek geçerlidir; bağlantıya sahip olan herkes katılabilir.
- Raporlar `chiz-reports.json` dosyasında en fazla 30 gün/1000 kayıtla tutulur; rapor edilen mesaj metni rapor kaydına eklenir ve uygulamada bir moderatör paneli yoktur. Raporlara yalnızca sunucu dosya sistemine erişen sunucu işletmecisi ulaşabilir. Rapor gönderen kodu bağlantıdaki istemciden gelir ve doğrulanmış hesap kimliği değildir.
- Engelleme listesi yalnızca o tarayıcı/cihazın `localStorage` alanındadır; engellenen kişinin oda metni, DM'i, arkadaş kartı ve sesi bu cihazda gizlenir. Başka cihazlara eşitlenmez.
- Mevcut Chiz kodları parola veya kimlik doğrulama değildir; kullanıcı adı/kod istemci tarafından seçilebilir. Bu nedenle kodu özel veri erişimini yetkilendirmek için kullanmayın. Özel grup davetindeki rastgele sır taşıyıcı yetkisidir; gizli tutun ve istemediğiniz kişilerle paylaşmayın.
- Arkadaş listeleri, istekler, ad/profil önbelleği ve konuşma istatistikleri veri dizinindeki `chiz-friends.json` dosyasına yazılır. Bu dosya kullanıcıya özel/duyarlı bilgi içerebilir; erişimini koruyun ve depolama yedeklemesi/sürekliliğini barındırma sağlayıcınızla ayrıca doğrulayın. Geçici dosya sistemli barındırmada `CHIZ_DATA_DIR` kalıcı diske yönlendirilmezse dosyaların kalıcılığı garanti edilmez.
- Geçici odalarda oluşturucu, bağlı kaldığı sürece katılımcı çıkarabilir; oluşturucu ayrılırsa yetki bağlı bir katılımcıya geçer. Sabit odalarda sunucu tarafı yönetici/rol sistemi yoktur. Rapor sınırı bağlantı başınadır.
- Ses ve canlı yayınlar varsayılan olarak WebRTC eşler arası bağlantısıyla taşınır; başarısız/uygunsuz doğrudan bağlantılarda TURN trafiği aktarabilir. Oda metinleri, arkadaş işlemleri ve bağlantı sinyalleşmesi uygulama sunucusundan geçer.
- Uygulama uçtan uca şifreleme veya sunucuya karşı mahremiyet garantisi sunmaz. Sunucuya ve TURN sağlayıcısına güven varsayımlarını göz önünde bulundurun; hassas bilgi paylaşmayın.
- Tarayıcıdaki bazı ayarlar ve kimlik/arkadaş kodu `localStorage`'da tutulur; tarayıcı verilerini temizlemek bu istemci tarafı verileri sıfırlayabilir.
- `npm start` ile çalıştırılan yerel Node sunucusu HTTPS'i kendisi yapılandırmaz. İnternet erişimi için HTTPS sonlandıran bir ters vekil veya bunu sağlayan bir barındırma hizmeti gerekir.

## Testler

```sh
npm test
```

Test komutu Node.js yerleşik test çalıştırıcısıyla (`node --test`) `tests/` altındaki testleri çalıştırır. Regresyon testleri ekran paylaşımını, profil fotoğrafı yedeğini, sunucu yeniden başlatıldığında herkese açık sohbet geçmişini, grup davetlerini, raporlamayı ve oda yöneticisi davranışını kapsar; tüm tarayıcı ve ağ kombinasyonları için uçtan uca test değildir.

## Windows masaüstü paketi ve sürüm

Windows NSIS kurulum paketini yerelde oluşturmak için:

```sh
npm run dist
```

`electron-builder` çıktıyı `dist/` altına yazar; bu komut yayın yapmaz. `npm run release`, paket oluşturmanın yanında `package.json` içindeki GitHub yayıncısına paket yayımlamayı dener; bu nedenle GitHub erişimi ve doğru sürüm/yayın hazırlığı gerektirir. Bu depoda masaüstü paket hedefi Windows NSIS olarak yapılandırılmıştır.

Uygulamadaki sürüm bilgisi `package.json`'dan, sürüm notları `public/releases.json` içindeki `title` ve `highlights` alanlarından gelir. Yeni bir sürüm hazırlarken ikisini de güncelleyin ve paketleme/yayın ayarlarını doğrulayın. Bu kılavuzdaki komutlar herhangi bir dağıtım veya sürüm yayımlamaz.

## Proje yapısı

| Yol | Amaç |
| --- | --- |
| `server.js` | HTTP statik dosya sunucusu, WebSocket sinyalleşmesi ve oda/arkadaş işlevleri. |
| `main.js` | Electron ana süreci: pencere, tepsi, izinler, ekran kaynağı seçimi ve güncelleyici. |
| `public/index.html` | Web arayüzü, istemci mantığı, WebRTC, sohbet ve ayarlar. |
| `public/preload.js` | Electron arayüzüyle sınırlı ve güvenli IPC köprüsü. |
| `public/picker.html` | Electron'daki ekran/pencere kaynağı seçicisi. |
| `public/sw.js`, `public/manifest.json` | PWA uygulama kabuğu önbelleği ve yükleme metadata'sı. |
| `public/rnnoise/` | RNNoise/GTCRN ses işleme modülleri ve WASM dosyaları. |
| `public/releases.json` | Arayüzde gösterilen sürüm notları. |
| `app-config.json` | Electron istemcisi için varsayılan sunucu URL'si. |
| `render.yaml` | Render Node web hizmeti yapılandırma tarifi. |
| `tests/` | Node.js yerleşik test çalıştırıcısıyla çalışan regresyon testleri. |
| `scripts/fix-mic.ps1` | Electron'da sunulan Windows mikrofon sorun giderme betiği. |

## Lisans

Bu proje [MIT Lisansı](LICENSE) ile lisanslanmıştır.
