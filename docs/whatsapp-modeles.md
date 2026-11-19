# Modèles WhatsApp — à soumettre à Meta (via Kapso)

Ces modèles servent aux messages que l'agence envoie d'elle-même : confirmations, offres, relances,
demandes d'avis. Meta doit les **approuver** avant le premier envoi.

Les réponses d'un conseiller dans une conversation ouverte par le client (fenêtre de 24 h) n'ont pas
besoin de modèle.

## Comment les créer

1. Dans Kapso, ouvrir **WhatsApp › Templates › New template**, sur le **vrai numéro** de l'agence.
   Le numéro « Sandbox » ne gère pas les modèles.
2. Recopier, pour chaque modèle :
   - le **nom** (minuscules et `_`) ;
   - la **catégorie** ;
   - la **langue** ;
   - le **corps** ;
   - les **exemples** des variables.
3. Choisir le **type de variable « nommé »** (Named) et garder **exactement** les noms ci-dessous,
   par exemple `{{client_first_name}}`. Ce sont les noms de l'API : chaque variable se remplit
   alors toute seule, sans correspondance à régler.
4. Après approbation :
   - dashboard › WhatsApp : **Synchroniser les modèles** ;
   - puis, dans **Déclencheurs**, pour chaque étape : activer, choisir le modèle et la langue.

### Règles de Meta respectées

| Règle | Application dans ces modèles |
|---|---|
| Début et fin du corps | Le corps ne commence ni ne finit par une variable |
| Variables collées | Jamais deux variables collées l'une à l'autre |
| Longueur | Moins de 1 024 caractères |
| Contenu UTILITY | Information sur le dossier uniquement, sans promotion. Sinon Meta reclasse le modèle en MARKETING, qui exige l'accord « offres » du client |
| Liens | Dans le texte. WhatsApp les rend cliquables. Le lien du dossier contient son jeton de sécurité et ne peut pas être une adresse fixe de bouton |

### Variables disponibles

| Variable | Exemple |
|---|---|
| `client_first_name` | Sara |
| `client_name` | Sara Bennani |
| `reservation_ref` | FMT-20261119-AB12 |
| `package_title` | Séjour à Istanbul |
| `travel_start` / `travel_end` | 08/12/2026 / 15/12/2026 |
| `pax` | 3 |
| `total` / `paid` / `remaining` | 22 800 / 6 840 / 15 960 |
| `deposit_amount` | 6 840 |
| `deadline_at` | jeudi 19 novembre 2026 à 11 h 00 |
| `dossier_url` | https://www.followmetravel.ma/dossier/… |
| `client_space_url` | https://www.followmetravel.ma/profil |
| `payment_amount` | 6 840 |
| `installment_label` / `installment_amount` / `installment_due_date` / `days_late` | Solde / 15 960 / 23/11/2026 / 3 |
| `review_url` | https://g.page/r/…/review |
| `agency_name` / `agency_phone` | Follow Me Travel / +212 664 586 425 |

---

## 1. Parcours de pré-réservation

### `fmt_prereservation_recue` — déclencheur « Pré-réservation reçue »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Nous avons bien reçu votre pré-réservation {{reservation_ref}} pour {{package_title}} (départ le {{travel_start}}).

Notre équipe étudie votre dossier et vérifie les disponibilités auprès de l'hôtel. Nous revenons vers vous au plus vite avec notre offre.

Suivre votre dossier : {{dossier_url}}

L'équipe {{agency_name}}
```

### `fmt_offre_envoyee` — déclencheur « Offre envoyée »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Votre offre pour {{package_title}} est prête (dossier {{reservation_ref}}, total {{total}} DH).

Vous y trouverez la fiche de réservation et les conditions de vente et d'annulation. Pour garder vos chambres, merci de l'accepter avant le {{deadline_at}}.

Voir et accepter l'offre : {{dossier_url}}

L'équipe {{agency_name}}
```

### `fmt_offre_rappel` — déclencheur « Rappel : offre à accepter »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Petit rappel : votre offre pour {{package_title}} (dossier {{reservation_ref}}) est à accepter avant le {{deadline_at}}. Passé ce délai, les chambres seront libérées.

Accepter l'offre : {{dossier_url}}

L'équipe {{agency_name}}
```

### `fmt_offre_acceptee_paiement` — déclencheur « Offre acceptée — paiement »
Catégorie **UTILITY** · langue **fr**

```
Merci {{client_first_name}}, votre offre est acceptée (dossier {{reservation_ref}}).

Pour confirmer votre réservation, l'acompte de {{deposit_amount}} DH est à régler avant le {{deadline_at}} : à l'agence, par virement ou par versement. Les modalités sont dans votre dossier.

Après paiement, vous pouvez y déposer votre reçu : {{dossier_url}}

L'équipe {{agency_name}}
```

### `fmt_acompte_rappel` — déclencheur « Rappel : acompte à régler »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Rappel : l'acompte de {{deposit_amount}} DH de votre dossier {{reservation_ref}} est attendu avant le {{deadline_at}}. Sans paiement ni reçu à cette date, la pré-réservation sera annulée.

Modalités et dépôt du reçu : {{dossier_url}}

L'équipe {{agency_name}}
```

### `fmt_recu_recu` — déclencheur « Reçu de paiement reçu »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Nous avons bien reçu votre reçu de paiement pour le dossier {{reservation_ref}}. Notre équipe le vérifie ; aucun délai ne court en attendant.

Votre dossier : {{dossier_url}}

L'équipe {{agency_name}}
```

### `fmt_recu_refuse` — déclencheur « Reçu refusé »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Nous n'avons pas pu valider le reçu déposé pour le dossier {{reservation_ref}}. Le motif et la nouvelle échéance ({{deadline_at}}) sont indiqués dans votre dossier.

Déposer un nouveau reçu : {{dossier_url}}

L'équipe {{agency_name}} — {{agency_phone}}
```

### `fmt_prereservation_expiree` — déclencheur « Pré-réservation expirée »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Le délai de votre pré-réservation {{reservation_ref}} ({{package_title}}) est dépassé : elle a été annulée et les chambres ont été libérées.

Vous pouvez refaire une demande à tout moment, ou nous appeler au {{agency_phone}}.

L'équipe {{agency_name}}
```

### `fmt_prereservation_refusee` — déclencheur « Pré-réservation refusée »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Nous sommes désolés : nous n'avons pas pu confirmer de disponibilité pour votre demande {{reservation_ref}} ({{package_title}}, départ le {{travel_start}}).

Le détail est dans votre dossier : {{dossier_url}}
Pour une autre date ou un autre hôtel : {{agency_phone}}

L'équipe {{agency_name}}
```

### `fmt_reservation_confirmee` — déclencheur « Réservation confirmée »
Catégorie **UTILITY** · langue **fr**

```
Bonne nouvelle {{client_first_name}} : votre réservation {{reservation_ref}} est confirmée !

{{package_title}}, du {{travel_start}} au {{travel_end}}, {{pax}} voyageur(s). Déjà réglé : {{paid}} DH, reste : {{remaining}} DH.

Prochaine étape : les pièces d'identité de chaque voyageur, à déposer dans votre dossier : {{dossier_url}}

L'équipe {{agency_name}}
```

### `fmt_pieces_voyageurs` — déclencheur « Pièces des voyageurs »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Pour préparer votre voyage {{package_title}} (dossier {{reservation_ref}}), merci de déposer les pièces de chaque voyageur (passeport ou CIN selon le voyage) dans votre dossier en ligne : {{dossier_url}}

Les fichiers sont conservés de façon confidentielle.

L'équipe {{agency_name}}
```

### `fmt_pieces_rappel` — déclencheur « Rappel : pièces manquantes »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Il manque encore des pièces de voyageurs pour votre dossier {{reservation_ref}} (départ le {{travel_start}}). Merci de les déposer dès que possible : {{dossier_url}}

L'équipe {{agency_name}}
```

## 2. Paiements et suivi du dossier

### `fmt_paiement_recu` — déclencheur « Paiement enregistré »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Nous avons enregistré votre paiement de {{payment_amount}} DH pour le dossier {{reservation_ref}}. Total réglé : {{paid}} DH, reste à payer : {{remaining}} DH.

L'équipe {{agency_name}}
```

### `fmt_echeance_rappel` — déclencheur « Échéance à venir »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Rappel : l'échéance « {{installment_label}} » de {{installment_amount}} DH de votre dossier {{reservation_ref}} est prévue le {{installment_due_date}}.

Votre espace : {{client_space_url}}

L'équipe {{agency_name}}
```

### `fmt_echeance_retard` — déclencheur « Échéance en retard »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

L'échéance « {{installment_label}} » de {{installment_amount}} DH de votre dossier {{reservation_ref}} était prévue le {{installment_due_date}} ({{days_late}} jour(s) de retard). Merci de la régler ou de nous contacter au {{agency_phone}}.

L'équipe {{agency_name}}
```

### `fmt_dossier_solde` — déclencheur « Dossier soldé »
Catégorie **UTILITY** · langue **fr**

```
Merci {{client_first_name}} : votre dossier {{reservation_ref}} est entièrement réglé.

Vos documents de voyage seront disponibles dans votre espace avant le départ du {{travel_start}} : {{client_space_url}}

L'équipe {{agency_name}}
```

### `fmt_reservation_annulee` — déclencheur « Réservation annulée »
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Votre réservation {{reservation_ref}} ({{package_title}}) est annulée. Le détail des conditions appliquées est dans votre espace : {{client_space_url}}

Pour toute question : {{agency_phone}}

L'équipe {{agency_name}}
```

### `fmt_avis_voyage` — déclencheur « Voyage terminé » (demandes d'avis)
Catégorie **UTILITY** · langue **fr**

```
Bonjour {{client_first_name}},

Bon retour de {{package_title}} ! Votre avis compte beaucoup pour nous et aide d'autres voyageurs à choisir.

Laisser un avis (1 minute) : {{review_url}}

Merci et à bientôt,
L'équipe {{agency_name}}
```

> Meta classe parfois les demandes d'avis en **MARKETING**. Si c'est le cas, seuls les clients qui
> ont accepté « offres » le recevront. Le texte reste valable tel quel.

## 3. Relance commerciale (MARKETING)

### `fmt_relance_reservation` — déclencheur « Réservation abandonnée » (envoi manuel)
Catégorie **MARKETING** · langue **fr** · uniquement aux clients ayant accepté « offres »

```
Bonjour {{client_first_name}},

Vous regardiez {{package_title}} : il reste des places au départ du {{travel_start}}. Voulez-vous qu'un conseiller vous aide à finaliser ?

Voir le voyage : {{package_url}}

L'équipe {{agency_name}}
```

---

## 4. Versions arabes

Elles se créent **sous le même nom de modèle**, avec la langue **ar**. Voici les plus utilisées ; les
autres suivent le même schéma.

### `fmt_prereservation_recue` · **ar**
```
مرحباً {{client_first_name}}،

توصلنا بطلب الحجز المبدئي {{reservation_ref}} الخاص بـ {{package_title}} (الانطلاق يوم {{travel_start}}).

فريقنا يدرس ملفكم ويتحقق من توفر الغرف لدى الفندق، وسنعود إليكم بعرضنا في أقرب وقت.

متابعة ملفكم: {{dossier_url}}

فريق {{agency_name}}
```

### `fmt_offre_envoyee` · **ar**
```
مرحباً {{client_first_name}}،

عرضكم الخاص بـ {{package_title}} جاهز (الملف {{reservation_ref}}، المجموع {{total}} درهم).

يتضمن استمارة الحجز وشروط البيع والإلغاء. للاحتفاظ بالغرف، يرجى قبوله قبل {{deadline_at}}.

الاطلاع على العرض وقبوله: {{dossier_url}}

فريق {{agency_name}}
```

### `fmt_offre_acceptee_paiement` · **ar**
```
شكراً {{client_first_name}}، تم قبول العرض (الملف {{reservation_ref}}).

لتأكيد الحجز، يرجى أداء التسبيق ({{deposit_amount}} درهم) قبل {{deadline_at}}: بالوكالة أو بتحويل أو إيداع بنكي. التفاصيل في ملفكم.

بعد الأداء، يمكنكم إرفاق وصل الأداء هنا: {{dossier_url}}

فريق {{agency_name}}
```

### `fmt_reservation_confirmee` · **ar**
```
خبر سار {{client_first_name}}: تم تأكيد حجزكم {{reservation_ref}}!

{{package_title}}، من {{travel_start}} إلى {{travel_end}}، عدد المسافرين: {{pax}}. المبلغ المؤدى: {{paid}} درهم، الباقي: {{remaining}} درهم.

الخطوة التالية: وثائق هوية كل مسافر، ترفع في ملفكم: {{dossier_url}}

فريق {{agency_name}}
```

### `fmt_avis_voyage` · **ar**
```
مرحباً {{client_first_name}}،

مرحباً بعودتكم من {{package_title}}! رأيكم يهمنا كثيراً ويساعد مسافرين آخرين على الاختيار.

اترك رأيك (دقيقة واحدة): {{review_url}}

شكراً وإلى اللقاء،
فريق {{agency_name}}
```
