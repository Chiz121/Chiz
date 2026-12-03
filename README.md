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
- **Sesli oda sahnesi:** Konuşanlar erişilebilir biçimde vurgulanır; dinleyici/oda rolü bilgisi ve el kaldırma akışı vardır. Mikrofon tepkisi animasyonu kapatılabilir. Oyun, sohbet ve film ses profilleri önceki ayarları geri alma seçeneğiyle uygulanır; kişi bazlı ses seviyeleri değişmez.
- **Ortak oda aktiviteleri:** Oda üyeleri paylaşılan çizim tahtası, hızlı anket/quiz, duyurulup sabitlenen plan kartı ve ortak kısa not kullanabilir. Not başlığı 80, metni 2000 karakterle sınırlıdır; açık oda notları sunucu diskine yazılır, özel grup notları grup araması sürerken bellekte tutulur. Çizimler/anketler/plan kartları geçicidir.
- **Birlikte izleme:** Oda sahibi olmayan katılımcılar da izinli HTTPS MP4/WebM/OGV bağlantısı paylaşarak izleme başlatabilir; fakat oynatmayı yalnızca başlatan kişi kontrol eder ve diğer katılımcılar videoyu açmadan önce onay verir. Yalnız `interactive-examples.mdn.mozilla.net`, `media.w3.org` ve `videos.pexels.com` hostları kabul edilir; iframe ya da kullanıcı HTML'i çalıştırılmaz. Video Chiz'de barındırılmaz ve ağ akışı Chiz sunucusundan geçmez.
- **Yerel altyazı ve efektler:** Altyazı yalnızca tarayıcının varsayılan mikrofonunu, SpeechRecognition cihaz-üzeri işlemi zorunlu kılabiliyorsa yazıya döker; uzaktaki katılımcıları kapsamaz ve harici tanımaya geri düşmez. Çeviri yapılandırılmış bir sağlayıcı olmadığı için desteklenmez. Kısa efektler kullanıcı tıklamasıyla sadece bu cihazda çalar; mikrofona eklenmez veya odaya yayınlanmaz. Sesli mesaj kaydı/paylaşımı bu sürümde yoktur.
- **Oda sohbeti:** Mesaj gönderme, alıntıyla yanıtlama, konu başlığı altında yanıtlar, mesaj tepkileri, silme, yazıyor göstergesi ve oda konuşma istatistikleri. Herkese açık oda geçmişi sunucuda en fazla 100 mesaj/oda ve 30 gün sınırıyla saklanır.
- **Evrensel arama:** Tek arama alanı kanalları, o an çevrimiçi olan kişileri ve herkese açık mesajları bulur. Chiz'de ayrı sunucu nesnesi bulunmadığından arama mevcut açık odalarla sınırlıdır; özel grup aramaları ve doğrudan mesajlar aranmaz.
- **Bahsetmeler ve bildirim tercihleri:** `@kişi`, `@owner`/`@moderator`/`@member` ve `@everyone` önerileri; tüm mesaj, kişi, rol ve herkes bildirimleri ayrı ayrı ayarlanabilir.
- **Okunmamışlar, taslaklar ve klavye:** Kanal başına okunmamış sayısı ve çevrimdışı kanal/konu taslakları bu cihazda saklanır. `Ctrl+K` veya `/` aramayı açar; arama ve bahsetme önerileri klavyeyle kullanılabilir.
- **Arkadaşlar ve doğrudan mesajlar:** Chiz koduyla arkadaş ekleme, istekleri yönetme, çevrimiçi durumunu ve bulunduğu odayı görme, davet gönderme ve bire bir mesajlaşma. Doğrudan mesajlarda emoji tepkileri bulunur.
- **Hesaplar ve eşitleme:** İsteğe bağlı yerel kullanıcı adı/parola hesabı; arkadaş kodu, profil ve ayarlar oturum açılan cihazlar arasında eşitlenir. Parolalar scrypt ile hash'lenir; e-posta teslimatı veya harici OAuth yoktur.
- **Şifreli DM ve kurtarma:** Oturum açmış, birbirini arkadaş olarak eklemiş hesaplar arasındaki yeni DM'ler Web Crypto RSA-OAEP/AES-GCM ile istemcide şifrelenir. Özel kurtarma parolası, dışa aktarılabilir anahtar yedeğini açar; bu parola sunucuya gönderilmez.
- **Oda dosyaları:** Açık odalarda oturum açmış kullanıcılar en fazla 5 MB PNG/JPEG/WebP, PDF veya TXT paylaşabilir. Dosya adı ve içerik imzası doğrulanır; indirme aynı odaya katılmış oturum ister.
- **Oda rolleri ve mesaj yönetimi:** Kullanıcı tarafından oluşturulan odalarda sahip/moderatör/üye rolleri ve sunucu tarafı yetki denetimi; oda ve DM mesajları için süre sınırı içinde düzenleme/silme.
- **Grup aramaları:** 24 saat geçerli, tahmin edilmesi güç davet bağlantılarıyla en fazla 8 kişilik özel WebRTC araması. Bağlantıya sahip olan herkes katılabilir.
- **Güvenlik araçları:** Kullanıcıyı bu cihazda engelleme, oda mesajı/kullanıcısı raporlama ve özel oda oluşturucusunun katılımcı çıkarabilmesi.
- **Mobil ve PWA:** Mobil uyumlu arayüz ve HTTPS/localhost üzerinde yüklenebilir uygulama kabuğu. Çevrimdışıyken arayüz açılabilir; sohbet ve aramalar için ağ bağlantısı gerekir.
- **Bağlantı durumu:** Sunucu/ağ durumunu görünür kılma, WebSocket yeniden bağlanması ve WebRTC ICE bağlantısını yeniden başlatma denemeleri.
- **Ses ve cihaz ayarları:** Mikrofon ve hoparlör seçimi, ses düzeyi, kişi bazında ses ayarı, yankı/gürültü engelleme, gürültü kapısı, alçak kesme, RNNoise ve GTCRN filtreleri, müzik modu, bas-konuş ve AFK mikrofon kapatma.
- **Kamera ve ekran paylaşımı:** Kamera veya ekran yayını, yayın kalitesi ayarları ve yerel/uzak yayınları görüntüleme. Yayınlar tam ekrana alınabilir; `Escape` ile çıkılır. Electron'da kaynak seçici ve yerel önizlemeyi ekran yakalamasından ayıran korumalı pencere kullanılır.
- **Profil ve görünüm:** Durum, profil rengi, fotoğraf, banner ve unvan; favori oyunlar, ilgi alanları ve kısa kişisel karttan oluşan isteğe bağlı profil vitrini. Vitrin görünürlüğü kapalı, yalnızca arkadaşlar veya herkes olarak seçilebilir. Tema, vurgu rengi, arka plan, isim ve konuşma halkası stilleri.
- **Oda karşılama mesajı:** Oda sahibi, yeni katılanlara yalnızca o odada gösterilecek en fazla 160 karakterlik bir mesaj ayarlayabilir veya kapatabilir. Mesaj HTML olarak çalıştırılmaz; ses, otomatik oynatma veya katılımcı takibi yoktur.
- **Bildirimler ve masaüstü deneyimi:** Katılma/ayrılma bildirimleri, kullanıcı tercihleriyle denetlenen mesaj/bahsetme bildirimleri, istemci destekliyorsa masaüstü bildirimleri ve Electron'da sistem tepsisi, açılışta başlatma ve güncelleme denetimi.

Özelliklerin bir kısmı tarayıcı ve işletim sistemi izinlerine veya Electron masaüstü istemcisine bağlıdır.

## Nasıl çalışır

1. `server.js`, `public/` içindeki istemci dosyalarını HTTP üzerinden sunar ve WebSocket bağlantılarını yönetir.
2. İstemci WebSocket üzerinden oda durumunu, sohbeti, arkadaş etkinliklerini ve WebRTC bağlantısı için sinyalleşme iletilerini taşır.
3. Oda sesleri, kamera ve ekran akışları WebRTC ile eşler arasında aktarılır. Sunucu bağlantı kurulumuna aracılık eder; uygun bir doğrudan bağlantı kurulamayan ağlarda TURN aktarıcısı gerekebilir.
4. Birlikte izleme yalnızca allowlist içindeki harici video URL'sini oda katılımcılarına yollar; medya dosyası uygulamanın depolamasına alınmaz. Tarayıcı oynatması kaynak sunucunun CORS, hotlink ve erişim politikasına bağlıdır; bu koşullar sağlanmadığında Chiz bunları aşmaz.
5. Hesaplar, oturumlar, arkadaş/profil verileri, genel oda geçmişi, raporlar, oda notları ve yerel dosya paylaşımı `CHIZ_DATA_DIR` altına yazılır. Electron kabuğu (`main.js`), yapılandırılmış bir web sunucusunu açar. Yerel geliştirme seçeneği etkinleştirildiğinde aynı süreçte `server.js`'i başlatır.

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
| `CHIZ_DATA_DIR` | Hesap/oturum, arkadaş/istatistik, herkese açık sohbet geçmişi, oda notları, rapor ve dosyalar için veri dizini; varsayılan proje dizinidir. Kalıcılık için bu yolu sağlayıcının kalıcı ve erişimi korunan diskine yönlendirin. |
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

- Genel ve kullanıcıların oluşturduğu açık oda mesajları, konu yanıtları ve tepkiler `chiz-chat.json` dosyasında oda başına son 100 mesaj ve 30 günle sınırlı tutulur. Bu odalar herkese açıktır; odaya katılabilen herkes geçmişi okuyabilir. Evrensel arama yalnız bu açık oda geçmişinde çalışır. İstemci ayrıca son 50 mesajı `localStorage`'da önbelleğe alır.
- Bire bir mesaj geçmişi sunucu belleğinde kalır; kalıcı dosyaya veya PWA önbelleğine yazılmaz. Özel grup çağrısı mesajları yalnızca çağrı süresince bellekte tutulur; davetler `chiz-groups.json` içinde en fazla 24 saat saklanan taşıyıcı sırlardır. Sunucu yeniden başlatılsa da bağlantı süresi dolana dek geçerlidir; bağlantıya sahip olan herkes katılabilir.
- Hesaplar, scrypt parola hash'leri ve hash'lenmiş oturum belirteçleri `chiz-accounts.json` içinde tutulur. Oturum çerezi HttpOnly/SameSite=Lax'tır; HTTPS'de Secure olur. Yazma API'leri aynı kaynak ve özel istek başlığını, WebSocket de Origin başlığını doğrular. Profil ayarları 300 KB ile sınırlıdır. İnternet dağıtımında HTTPS ve özgün Host/`X-Forwarded-Proto` başlıklarını koruyan bir ters vekil gerekir. Hesap parolası sıfırlama, e-posta, OAuth ve hesap silme MVP'de yoktur.
- Yeni E2EE DM'ler yalnızca iki hesabın arkadaş olduğu ve şifreleme anahtarlarının kurulduğu durumda gönderilir. Özel anahtar, kullanıcı kurtarma parolasından PBKDF2 ile türetilen anahtarla AES-GCM kullanılarak istemcide şifrelenir; mesaj anahtarı AES-GCM, anahtar zarfları RSA-OAEP kullanır. Sunucu mesaj içeriğini veya özel anahtarı görmez ancak hesap/kod, alıcı, zaman ve trafik metaverisini görür. Bu MVP'de anahtar parmak izi karşılaştırması/şeffaflık yoktur; sunucu işletmecisi veya ele geçirilmiş web sunucusu açık anahtarı ya da istemci kodunu değiştirebilir. Bu nedenle aktif sunucu saldırılarına karşı koruma sağlamaz. Kurtarma parolasını kaybedersen özel anahtar yedeği açılamaz; sunucu tarafından sıfırlama ya da parola kurtarma yoktur. Yedek sunucuda şifreli saklanır; yedek/parola için ayrıca çevrimdışı güvenli kopya tut.
- Eski anonim/şifresiz DM'ler E2EE'ye dönüştürülemez. Uygulama bunları geçmişte şifresiz olarak uyarır; mevcut DM geçmişi sunucu belleğindedir ve yeniden başlatmada kaybolur. Anonim, E2EE anahtarı olmayan veya hesap kullanmayan kişilerle yeni mesajlar da eski şifresiz ve geçici yolu kullanır.
- `chiz-files/` altındaki dosyalar hesap başına 200, sunucu başına 1000 dosya ve dosya başına 5 MB sınırına tabidir; hesap başına dakikada en fazla 10 dosya yüklenebilir ve dosyalar 30 gün sonra temizlenir. İzin verilen türler PNG/JPEG/WebP/PDF/TXT'tir; içerik yapısı doğrulanır, indirme yalnızca oturum açmış ve ilgili açık odaya bağlı istemciye verilir. Bu yerel disk MVP'sinde virüs tarama, nesne depolama, yedekleme ve çoklu sunucu paylaşımı yoktur; saklama için kalıcı disk gereklidir.
- Raporlar `chiz-reports.json` dosyasında en fazla 30 gün/1000 kayıtla tutulur; rapor edilen mesaj metni rapor kaydına eklenir ve uygulamada bir moderatör paneli yoktur. Raporlara yalnızca sunucu dosya sistemine erişen sunucu işletmecisi ulaşabilir. Rapor gönderen kodu bağlantıdaki istemciden gelir ve doğrulanmış hesap kimliği değildir.
- Engelleme listesi yalnızca o tarayıcı/cihazın `localStorage` alanındadır; engellenen kişinin oda metni, DM'i, arkadaş kartı ve sesi bu cihazda gizlenir. Başka cihazlara eşitlenmez.
- Henüz hesaba bağlanmamış eski Chiz kodları parola veya kimlik doğrulama değildir; istemcide seçilebilir ve ilk hesap kaydı bunları bağlayabilir. Eski kod sahipliği doğrulanamaz; kodu özel veri erişimi için kimlik kanıtı saymayın. Hesap kodu bir kez hesaba bağlandıktan sonra sunucu tarafından doğrulanır. Özel grup davetindeki rastgele sır taşıyıcı yetkisidir; gizli tutun ve istemediğiniz kişilerle paylaşmayın.
- Arkadaş listeleri, istekler, ad/profil önbelleği ve konuşma istatistikleri veri dizinindeki `chiz-friends.json` dosyasına yazılır. Bu dosya kullanıcıya özel/duyarlı bilgi içerebilir; erişimini koruyun ve depolama yedeklemesi/sürekliliğini barındırma sağlayıcınızla ayrıca doğrulayın. Geçici dosya sistemli barındırmada `CHIZ_DATA_DIR` kalıcı diske yönlendirilmezse dosyaların kalıcılığı garanti edilmez.
- Hesap profil vitrini, seçilen görünürlükle hesap profilinde eşitlenir; misafir vitrini yalnızca cihazın `localStorage` alanında tutulur ve sunucuda kalıcılaştırılmaz. `friends` seçeneği yalnızca karşılıklı arkadaş olarak kayıtlı, hesapla oturum açmış kişilere görünür; `closed` varsayılandır. Profil vitrini kısa metin ve sınırlı liste alanlarından oluşur, medya yüklemez ve HTML çalıştırmaz.
- Oda sahibi selamları `chiz-room-greetings.json` dosyasında saklanır. Hesap sahibi tarafından ayarlanan açık oda mesajları sunucu diskinde kalıcıdır; misafir sahiplerinin ve özel grup odalarının ayarları bellekte kalır. Selam yalnızca aynı odaya yeni katılan kişiye gönderilir, en fazla 160 karakterdir ve kullanıcı kapatabilir.
- Kullanıcıların oluşturduğu odalarda sahibi, hesapla oturum açmış oda üyelerine moderatör rolü verebilir; sahibi/moderatör sunucu tarafında katılımcı çıkarabilir. Üyeler yalnızca kendi mesajlarını düzenleyebilir (15 dakika) veya silebilir (1 saat); moderatörler mesaj silebilir ve pin yönetebilir. Sabit sistem odalarında önceden atanmış bir sahip/moderatör yoktur; mesaj sahibi kendi mesajını pinleyebilir.
- Ses ve canlı yayınlar varsayılan olarak WebRTC eşler arası bağlantısıyla taşınır; başarısız/uygunsuz doğrudan bağlantılarda TURN trafiği aktarabilir. Oda metinleri, arkadaş işlemleri ve bağlantı sinyalleşmesi uygulama sunucusundan geçer.
- El kaldırma durumu oda içi geçicidir ve odadan ayrılınca temizlenir. Altyazı metni yalnızca açık durumdaki istemci arayüzünde gösterilir; sunucuya, sohbet geçmişine veya yerel saklamaya yazılmaz. Ses profilleri/animasyon/efekt düzeyi kullanıcı ayarları olarak saklanır. Ses efektleri yerel Web Audio çıkışına gider; WebRTC ses akışına veya mikrofona bağlanmaz.
- E2EE yalnızca yukarıda belirtilen, anahtarları kurulmuş hesap DM'leri içindir; oda sohbeti, dosyalar, ses/video ve eski anonim DM'ler uçtan uca şifrelenmez. Sunucu ve TURN sağlayıcısına ilişkin güven varsayımlarını göz önünde bulundurun.
- Okunmamış kanal imleçleri ve çevrimdışı taslaklar `localStorage`'da bu cihaz için tutulur; hesaplar arasında veya sunucuyla eşitlenmez. Tarayıcı verilerini temizlemek bunları silebilir. Özel grup araması taslakları grup arama adını kullanır ve yalnız istemcide kalır.
- `chat-activity` WebSocket olayı yalnız açık kanal adı, mesaj kimliği, zaman damgası ve gönderen kodunu taşır; başka bir kanaldaki mesaj metnini aktarmaz. Okunmamış imleçleri istemcinin sağladığı zaman damgalarıdır ve güvenlik/erişim denetimi olarak kullanılmaz.
- Oda notları `chiz-room-activities.json` dosyasında saklanır; açık odalarda sonradan tekrar katılan üyeler notu görür. Dosya boyutu oda başına 80 karakterlik başlık ve 2000 karakterlik metinle sınırlıdır, otomatik saklama süresi yoktur; sunucu operatörünün disk yedekleme/erişim kuralları geçerlidir. Özel grup odalarındaki not ve tüm anket, çizim ve plan kartları sunucu belleğinde geçicidir; grup araması kapanınca veya sunucu yeniden başlayınca kaybolur ve sohbet araması/geçmişine eklenmez.
- Birlikte izleme URL doğrulaması sunucuda HTTPS şeması, tam host allowlist'i ve doğrudan video uzantısıyla yapılır. Oturum sahibi tek kontrol yetkilisidir; her katılımcının açık rızası olmadan playback durumu o kişiye iletilmez. Kaynak sunucu erişimi reddedebilir veya CORS/yayın politikası nedeniyle oynatmayı engelleyebilir; medya içeriği sunucuda barındırılmaz ya da proxy edilmez.
- Çizim noktaları 0–1 aralığında ve çizgi başına 120 noktayla, oda tahtası 100 çizgiyle; anket soruları 140, seçenek sayısı 2–6, seçenek metni 60 karakter ve toplam katılımcı oyu 500 ile sınırlıdır. Oda üyesi başına tek oy tutulur; sunucu oda üyeliği/oda rolünü kendi bağlantı durumundan doğrular, istemcinin rol iddiasına güvenmez.
- `npm start` ile çalıştırılan yerel Node sunucusu HTTPS'i kendisi yapılandırmaz. İnternet erişimi için HTTPS sonlandıran bir ters vekil veya bunu sağlayan bir barındırma hizmeti gerekir.

## Testler

```sh
npm test
```

Test komutu Node.js yerleşik test çalıştırıcısıyla (`node --test`) `tests/` altındaki testleri çalıştırır. Regresyon kapsamı scrypt/CSRF/origin oturumlarını, hesap ve profil kalıcılığını, E2EE anahtar yedeği ve mesaj gidiş-dönüşünü, sunucu tarafı oda yetkilerini, dosya türü/erişim kontrollerini, oda etkinliği URL/consent/payload sınırlarını, özel oda yalıtımını, XSS güvenli metin gösterimini ve mevcut sohbet/arama özelliklerini içerir; tüm tarayıcı ve ağ kombinasyonları için uçtan uca test değildir.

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
| `public/crypto.js` | Web Crypto tabanlı DM şifreleme ve kullanıcı denetimli kurtarma yedeği. |
| `public/room-activities.js` | Oda çizim tahtası, anket, plan kartı, not ve birlikte izleme arayüzü. |
| `public/room-join-sound.js` | Gerçek oda katılımlarını doğrulayan, yalnızca yerel kısa katılma sesi. |
| `public/picker.html` | Electron'daki ekran/pencere kaynağı seçicisi. |
| `public/sw.js`, `public/manifest.json` | PWA uygulama kabuğu önbelleği ve yükleme metadata'sı. |
| `public/rnnoise/` | RNNoise/GTCRN ses işleme modülleri ve WASM dosyaları. |
| `public/releases.json` | Arayüzde gösterilen sürüm notları. |
| `app-config.json` | Electron istemcisi için varsayılan sunucu URL'si. |
| `render.yaml` | Render Node web hizmeti yapılandırma tarifi. |
| `tests/` | Node.js yerleşik test çalıştırıcısıyla çalışan özellik ve güvenlik regresyon testleri. |
| `scripts/fix-mic.ps1` | Electron'da sunulan Windows mikrofon sorun giderme betiği. |

## Lisans

Bu proje [MIT Lisansı](LICENSE) ile lisanslanmıştır.
