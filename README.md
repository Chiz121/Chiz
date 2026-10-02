# Chiz

Sesli sohbet uygulaması: Node + WebSocket (sinyalleşme) + WebRTC (ses) + Electron (masaüstü).

## Çalıştırma
    npm install
    npm start          # http://localhost:3000 (tarayıcıda aç)
    npm run desktop    # Electron penceresi (sunucuyu kendisi başlatır)

Aynı ağdaki arkadaşların `http://SENIN-IP:3000` ile bağlanabilir ama mikrofon için adres
https veya localhost olmalı. İnternete açmak için sunucuyu HTTPS arkasına koy
(Caddy, Nginx, Render, Railway vb.).

## Notlar
- Ses eşten eşe (mesh) çalışır, oda başına ~6 kişiye kadar rahat gider.
- Bazı ağlarda (katı NAT) TURN sunucusu gerekir (coturn). `public/index.html` içindeki ICE listesine eklenir.
- Odalar `server.js` başındaki ROOMS listesinden değişir.
- Ekran paylaşımında yerel ve uzak yayınlar canlı video önizlemesiyle gösterilir. Masaüstü uygulamasında yerel önizleme, kendi uygulama penceresi/ekranı paylaşılırken ayna geri beslemesini önlemek için ekran yakalamasından korunan ayrı bir pencere kullanır; tam ekran düğmesi ve Escape ile çıkış yerel ve uzak yayınlarda çalışır.
- İlgili yerel regresyon testlerini `npm test` ile çalıştırın.
- Ayarlar'daki sürüm numarası `package.json` dosyasından, güncel sürüm notları `public/releases.json` dosyasından gelir. Yeni özellik eklerken kullanıcıya gösterilecek kısa notu `highlights` listesine ekleyin; metin uygulamada otomatik güncellenir. Yeni sürüm yayımlarken ayrıca `package.json` sürümünü artırın.
