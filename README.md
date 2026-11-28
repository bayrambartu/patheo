# Patheo

İş başvurularını tek yerde toplayan, her başvuruya özel (ve dürüst) CV hazırlayan iş arama ajandası.

**Stack:** Next.js 16 (App Router, Cache Components) · TypeScript · Tailwind 4 · PostgreSQL · Drizzle ORM · Auth.js (GitHub + e-posta/şifre)

## Kurulum

Gereksinim: Node 22+, PostgreSQL 15+.

```bash
npm install
cp .env.example .env.local     # değerleri doldur
createdb patheo
npm run db:migrate             # tabloları oluşturur
npm run dev                    # http://localhost:3000
```

`AUTH_SECRET` için: `openssl rand -base64 32`

### GitHub ile giriş (opsiyonel)

1. github.com/settings/developers → **New OAuth App**
2. Callback URL: `http://localhost:3000/api/auth/callback/github`
3. Client ID ve secret'ı `.env.local` içindeki `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET` alanlarına yaz.

Boş bırakırsan GitHub butonları görünmez, e-posta/şifre ile giriş çalışmaya devam eder.

## Komutlar

| Komut | Ne yapar |
|---|---|
| `npm run dev` | Geliştirme sunucusu |
| `npm run build` / `npm start` | Production build ve sunucu |
| `npm run typecheck` | TypeScript kontrolü |
| `npm run lint` | ESLint |
| `npm run db:generate` | Şema değişikliğinden migration üretir |
| `npm run db:migrate` | Migration'ları uygular |
| `npm run db:studio` | Veritabanı tarayıcısı |

## Yapı

```
src/
  auth.ts                  Auth.js yapılandırması
  db/schema.ts             Tüm tablolar (profil, başvurular, CV versiyonları…)
  app/(auth)/              /login, /register
  app/(app)/               Giriş gerektiren sayfalar: /tracker (+ /tracker/[id]), /profile, /settings
  lib/tracker.ts           Durumlar, metrik tanımları, filtreler, form doğrulama (saf fonksiyonlar)
drizzle/                   Üretilen SQL migration'ları
```

## Geliştirici notları

- **Oturum kontrolü:** `(app)/layout.tsx` içindeki `AuthGate` anonim kullanıcıyı `/login`'e yönlendirir. Cache Components nedeniyle sayfaların *statik* kısmı herkese açıktır; kullanıcıya özel veriyi her zaman `await getSession()` (`src/lib/session.ts`) sonrası, istek anında oku. Sunucu aksiyonlarında `requireUserId()` kullan.
- **Metrikler:** başvuru sayısı = Saved'de kalanlar ve hiç gönderilmeden geri çekilenler hariç hepsi. Response/interview oranları geçmişe bakar (mülakattan sonra reddedilen yine "mülakata girdi" sayılır); offer oranı = teklifler / mülakata ulaşanlar. Tanımlar `src/lib/tracker.ts` içinde, kovalar her zaman toplama eşittir.
- **Grafik renkleri:** `--viz-bar` (#d97706) dataviz doğrulayıcısından açık ve koyu temada geçti; değiştirirsen yeniden doğrula.
- **Uyum analizi:** model yalnızca iki dar iş yapar (ilandan gereksinimleri çıkarmak, her biri için hangi profil kaydının karşıladığını söylemek). Yüzde, "karşılandı" sayılan eşleşmelerin kodda hesaplanan ağırlıklı oranıdır (zorunlu 3x, tercih edilen 1x, kısmi 0,5x). Profilde gerçekten var olmayan bir kayda dayanan eşleşme otomatik "eksik" olur. Mantık `src/lib/analysis.ts`, sunucu akışı `src/lib/analyzer.ts` içinde.
- **Önbellek ve limit:** ilan ve profil değişmediyse aynı analiz yeniden hesaplanmaz ve sayılmaz (`inputs_hash`). Kullanıcı başına aylık limit `AI_MONTHLY_LIMIT` (varsayılan 50). Başarısız çağrılar sayılmaz.
- **Zaman damgaları UTC:** sütunlar `timestamp without time zone`; veritabanı bağlantısı `TimeZone=UTC` ile açılır (`src/db/index.ts`), aksi halde `now()` varsayılanları sunucunun yerel saatini yazar.
- **"Yalan yok" kuralı:** CV, yalnızca `profile_item` kayıtlarından seçilerek ve yeniden ifade edilerek üretilir. AI profilde olmayan bilgi ekleyemez.
