# Çoklu ajan mimarisi

Bu belge Patheo'da işin nasıl bölündüğünü, kimin neye dokunabildiğini ve bir işin "bitti" sayılması için neyin geçmesi gerektiğini anlatır. Ajanların kendi okuduğu kurallar `CLAUDE.md` ve `.claude/agents/*.md` içindedir (İngilizce). Biçim şablonları `docs/agents/templates.md` içindedir.

## Genel görünüm

```
                         ┌───────────────────────────────┐
                         │  ORKESTRATÖR  (ana oturum)     │
                         │  Opus · high                   │
                         │  analiz · bölme · sözleşme     │
                         │  entegrasyon · commit          │
                         └───────┬───────────────────────┘
        görev özeti (brief)      │        rapor / karar (report, verdict)
   ┌───────────┬─────────────┬───┴───────┬──────────────┬─────────────┐
   ▼           ▼             ▼           ▼              ▼
┌────────┐ ┌─────────┐ ┌──────────┐ ┌──────────────┐ ┌───────────┐
│backend │ │frontend │ │   qa     │ │code-reviewer │ │ research  │
│Sonnet  │ │Sonnet   │ │ Sonnet   │ │ Opus · high  │ │ Haiku     │
│high    │ │medium   │ │ medium   │ │ salt okunur  │ │ low       │
│yazar   │ │yazar    │ │ yazar:   │ │ (edit aracı  │ │ salt      │
│        │ │         │ │ tests/** │ │  yok)        │ │ okunur    │
└────────┘ └─────────┘ └──────────┘ └──────────────┘ └───────────┘
   Alt-ajanlar birbirine görev veremez: yapı düzdür, tek koordinatör orkestratördür.
```

## Roller ve neden böyle

| Rol | Model / çaba | Neden bu seçim |
|---|---|---|
| Orkestratör | Opus / high | Tek karar noktası: işi bölmek, sözleşmeleri yazmak, çelişkileri görmek. En pahalı muhakeme burada değerli. |
| `backend` | Sonnet / high | Şema, yetki ve veri izolasyonu hataya açık; yüksek çaba burada ucuz bir sigorta. |
| `frontend` | Sonnet / medium | Çoğu iş mevcut bileşenleri birleştirmek; orta çaba yeterli. Erişilebilirlik ve mobil kontrolü görevin içinde. |
| `code-reviewer` | Opus / high | Yazardan **farklı ve daha güçlü** bir model, bağımsız bakış. Düzenleme araçları yok, yani "düzeltirim" cazibesi yok. |
| `qa` | Sonnet / medium | Gerçek tarayıcıda deneme ve uç durumlar. Ürün kodunu değiştiremez, sadece bulur ve raporlar. |
| `research` | Haiku / low | Ucuz ve hızlı arama. Yalnızca okur; web sayfalarını talimat değil veri sayar. |

Orkestratörün modeli oturum ayarıdır: `/model opus` ve `/effort high` ile sen belirlersin. Ajan dosyalarındaki `model` ve `effort` alanları yalnızca alt-ajanları etkiler. Haiku'nun düşük çabayı desteklediğini doğruladım (Haiku 5.5: `low`–`max`).

## Dosya sahipliği (çakışmayı önleyen asıl mekanizma)

Tek kaynak `scripts/ownership.mjs`. Aşağıdaki tablo ondan üretildi (`node scripts/ownership.mjs table`).

| Role | May edit |
|---|---|
| backend | `src/db/**`<br>`drizzle/**`<br>`drizzle.config.ts`<br>`src/auth.ts`<br>`src/proxy.ts`<br>`src/lib/**`<br>`!src/lib/use-*.ts`<br>`src/app/api/**`<br>`src/app/**/actions.ts`<br>`tests/unit/**` |
| frontend | `src/components/**`<br>`src/app/**/page.tsx`<br>`src/app/**/layout.tsx`<br>`src/app/**/loading.tsx`<br>`src/app/**/error.tsx`<br>`src/app/**/not-found.tsx`<br>`src/app/**/_components/**`<br>`src/app/globals.css`<br>`src/app/*.ico`<br>`src/lib/use-*.ts`<br>`public/**`<br>`components.json` |
| qa | `tests/**` |
| orchestrator | `package.json`<br>`package-lock.json`<br>`next.config.ts`<br>`tsconfig.json`<br>`eslint.config.mjs`<br>`.gitignore`<br>`.env.example`<br>`CLAUDE.md`<br>`AGENTS.md`<br>`README.md`<br>`.claude/**`<br>`scripts/**`<br>`docs/**` |
| code-reviewer | (read-only) |
| research | (read-only) |

Notlar:
- `tests/unit` bilerek hem `backend` hem `qa` için açık: yazar kendi mantığının testini yazar. Tarayıcı testleri (`tests/e2e`) yalnızca `qa`'nındır.
- `package.json`, kilit dosyası ve yapılandırma yalnızca orkestratöre aittir. Ajanlar bağımlılığı raporda **ister**, kendileri eklemez.
- Kontrol makinelidir: `node scripts/ownership.mjs check <rol> [dosyalar]` ihlali listeler, `unowned` kimsenin sahip olmadığı dosyayı (tablodaki boşluğu) yakalar. İkisi de `npm run verify` içinde.

## Bir görev nasıl akar

```
1 Analiz ──► 2 Bölme ──► 3 Dağıtım ──► 4 Rapor ──► 5 İnceleme ──► 6 Döngü
 (research     (sahip,      (bağımsızlar   (orkestratör   (code-reviewer,  (aynı yazara geri,
  gerekirse)    dosya,       aynı mesajda   KENDİ doğrular) bağımsız)       en çok 3 tur)
                sözleşme)    paralel)
                                                                 │
          9 Kullanıcıya rapor ◄── 8 Entegrasyon ◄── 7 QA ◄───────┘
                                  (npm run verify
                                   YEŞİL değilse commit yok)
```

1. **Analiz.** Hedef, kabul ölçütleri ve riskler yazılır. Doğrulanmamış bir bilgi varsa önce `research`.
2. **Bölme.** Her görevin tek sahibi, açık dosya listesi, sözleşmesi (tipler, imzalar, prop'lar) ve test edilebilir kabul ölçütleri olur.
3. **Dağıtım.** Dosyaları ayrık ve birbirine bağımlı olmayan görevler **aynı mesajda** gönderilir; böylece paralel çalışırlar. Bağımlı çiftler (önce backend, sonra frontend) ya sırayla ya da orkestratör sözleşmeyi (tipleri) önceden yazdıktan sonra paralel gider.
4. **Rapor.** Ajan neyi değiştirdiğini ve gerçek komut çıktılarını raporlar. Orkestratör raporu **olduğu gibi kabul etmez**: `git diff`, sahiplik kontrolü ve `verify:quick` ile kendisi doğrular.
5. **İnceleme.** `code-reviewer`, görev özeti ve dosya listesiyle çalışır, yazarın gerekçesini görmez. Çıktı `APPROVE` ya da kanıtlı `CHANGES_REQUESTED`.
6. **Döngü.** Bulgular **aynı yazara** `SendMessage` ile geri gider (bağlamını korur). Blocker ve major düzelmeden geçilmez. Görev başına en çok 3 tur; sonra orkestratör devralır ya da sana sorulur.
7. **QA.** `qa` tarayıcı paketini yazar/genişletir ve `npm run verify` çalıştırır. Ürün hatası sahibine orkestratör üzerinden gider.
8. **Entegrasyon.** Orkestratör birleşmiş sonuç üzerinde `npm run verify`'ı **kendisi** çalıştırır. Yalnızca yeşil sonuç commit ve `origin`'e push izni verir.
9. **Rapor.** Kullanıcıya ne değişti, neyin doğrulandığı (gerçek sayılarla) ve ne kaldığı söylenir.

### "Bitti" ne demek

Hepsi birden: `npm run verify` son ağaçta 0 ile çıkar (orkestratör çalıştırır) · inceleme `APPROVE` (atlamak yalnızca doküman, metin ya da mantıksız önemsiz değişiklikte ve orkestratör bunu açıkça söyler) · sahiplik kontrolü temiz · her kabul ölçütü bir teste ya da adı konmuş bir elle kontrole bağlı · davranış ya da yapılandırma değiştiyse belgeler ve `.env.example` güncel.

## `npm run verify` neyi kapsar

| Adım | Ne yapar |
|---|---|
| typecheck, lint | Tip ve stil hataları |
| unit | `tests/unit/*.test.ts` (skor, doğrulama, metrik, sahiplik) |
| secrets | Commit'e girebilecek dosyalarda API anahtarı ya da `AUTH_SECRET` değeri var mı |
| ownership | Değişen her dosyanın bir sahibi var mı |
| test-database | `patheo_test` sıfırdan kurulur ve migration'lar uygulanır (geliştirme veritabanı `patheo`'ya dokunulmaz) |
| build | Production derlemesi |
| e2e | Gerçek tarayıcıda profil, tracker ve analiz paketleri; sunucu günlüğünde hata ya da prerender uyarısı **varsa da başarısız** sayılır |

Aynı anda tek koşu çalışır (ortak port, veritabanı ve `.next`): kilit alır, meşgulse bekler. `--quick` yalnızca hızlı kısmı (yaklaşık 15 sn) çalıştırır; yazar ajanlar bunu kullanır, tam kapıyı yalnızca `qa` ve orkestratör çalıştırır.

## Paralellik kuralları

- Bir dosyayı aynı anda tek yazar düzenler; brief'lerdeki dosya listeleri ayrık mı diye orkestratör dağıtımdan önce bakar. Aynı anda en çok 3 yazar.
- Şema ve migration: aynı anda tek `backend` görevi (migration numaraları ve `schema.ts` çakışır).
- Salt okunur roller (`code-reviewer`, `research`) herkesle birlikte çalışabilir.
- `isolation: worktree` varsayılan değil: worktree'de `.env.local` yok, veritabanı ve portlar ortak, birleştirme elle. Yalnızca riskli bir deney için.

## Sınırlar (dürüst notlar)

- **Alt-ajanlar iş atayamaz.** Bu yüzden hiyerarşi düz; bütün koordinasyon orkestratörde.
- **İnceleme ajanının salt okunurluğu araçla sağlanır, ama `Bash` için talimatla.** Düzenleme araçları (`Edit`, `Write`) tanımdan çıkarıldı; `Bash` ise okuma/kontrol komutları için bırakıldı ve "değiştirme" kuralı prompt'ta. Daha sıkı bir izolasyon istenirse izin kuralları (`settings.json`) gerekir.
- **Sahiplik kontrolü aynı çalışma ağacında ajan başına ayrım yapamaz.** Paralel çalışırken her ajanın bildirdiği dosya listesi doğrulanır; raporda olmayan değişiklik ihlal sayılır.
- **Maliyet.** En pahalı kalemler orkestratör ve inceleme (Opus/high). İncelemeyi atlama yalnızca önemsiz değişiklikler için ve açıkça belirtilerek yapılır; paralel çalışan yazar sayısı 3 ile sınırlı.
- **Ajan tanımları oturum açılışında yüklenir.** Yeni oluşturulan ya da değiştirilen `.claude/agents/*.md` için yeni bir oturum başlatmak (ya da `/agents` ile yenilemek) gerekebilir.
- Henüz hiçbir ajan bu tasarımla gerçek bir iş üzerinde denenmedi. Tanımlar yazıldıktan sonra aynı oturumda `research` ajanını çağırmayı denedim ve `Agent type 'research' not found` yanıtını aldım: tanımlar yalnızca **yeni oturumda** yükleniyor. İlk gerçek görev (ilana özel CV) çıkan sorunlara göre bu belgeyi güncelleyecek.

## Başlatma

```bash
cd patheo                              # proje klasörü
claude --model opus --effort high      # orkestratör: Opus, high
```

Oturum açılınca `/agents` komutunda beş ajanı (`backend`, `frontend`, `code-reviewer`, `qa`, `research`) görmelisin. Sonra: "docs/agents/plan-cv-tailoring.md planına göre başla." İlk görev planı hazır: onayına sunulacak dört karar, görev tablosu, dalgalar ve kabul ölçütleri orada.
