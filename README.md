# Organisateur Maison — Courses & Stock

Application web mobile-first installable (**PWA**) pour gérer ton stock de maison, faire tes courses au scan code-barres, valider tes achats en rentrant à la maison, et scanner tes sorties au quotidien.

## Fonctionnalités principales

- **En courses (`Courses → Mon Caddie`)** : scanne les articles au fur et à mesure, ajuste la quantité, coche les articles de ta liste. Fonctionne **hors-ligne** même si le magasin capte mal.
- **Retour maison (`Valider en stock`)** : ajuste le nombre de pièces (ex. pack de 6) et valide d'un clic pour ranger dans le stock.
- **Consommation (`Scanner → Consommer -1`)** : scanne un article consommé pour le retirer immédiatement du stock (avec bouton *Annuler* en cas d'erreur).
- **Alerte stock bas & liste auto** : quand un produit passe sous son seuil bas, il est proposé ou ajouté automatiquement à ta liste de courses.
- **Reconnaissance auto des codes-barres** : via *Open Food Facts* + mémorisation locale et dans ton propre catalogue.
- **Synchronisation Smartphone + PC** : via un projet gratuit **Supabase**.

---

## 1. Lancer tout de suite sur PC

Aucun serveur ni outil à installer : **double-clique directement sur `index.html`** dans ce dossier !

L'application s'ouvre directement dans ton navigateur (Chrome, Edge, Firefox...) avec ta synchronisation Supabase déjà active.

> Note : Sur PC sans webcam, tu peux saisir un code-barres à la main ou cliquer sur **« Tester un code-barres (démo) »** dans le scanner.

---

## 2. Connecter la synchronisation Supabase (Smartphone + PC)

1. Crée un compte et un projet gratuit sur [supabase.com](https://supabase.com).
2. Dans ton projet Supabase, ouvre **SQL Editor → New query**, copie tout le contenu de `supabase/schema.sql`, puis clique sur **Run** (cela crée les 3 tables : `organisateur_produits`, `organisateur_courses` et `organisateur_mouvements`).
3. Va dans **Project Settings → API** et récupère :
   - **Project URL** (`https://xxxx.supabase.co`)
   - **anon / public key**
4. Dans l'appli, va dans l'onglet **Réglages**, colle ces deux valeurs et clique sur **Enregistrer & Synchroniser**.

---

## 3. L'utiliser sur ton smartphone (avec la caméra !)

Sur smartphone (Android / iPhone), l'accès à la caméra et l'installation sur l'écran d'accueil nécessitent une adresse en **HTTPS**.

Le plus simple et gratuit (sans ligne de commande) :
- **Netlify Drop** : glisse-dépose tout ce dossier sur [app.netlify.com/drop](https://app.netlify.com/drop) → tu obtiens immédiatement ton lien `https://...netlify.app`.
- *(Alternatives gratuites : **GitHub Pages**, **Cloudflare Pages** ou **Vercel**.)*

Ensuite, pour éviter de retaper ta clé Supabase sur le téléphone :
1. Ouvre l'appli déployée en HTTPS sur ton PC et configure Supabase dans **Réglages**.
2. Clique sur **« 📱 Copier lien smartphone »**.
3. Envoie-toi ce lien (WhatsApp, mail, SMS) et ouvre-le sur ton téléphone : **Supabase est configuré automatiquement en 1 clic !**
4. Installe l'appli sur l'écran d'accueil :
   - **Android (Chrome)** : menu `⋮` → *Ajouter à l'écran d'accueil* / *Installer l'application*.
   - **iPhone (Safari)** : bouton *Partager* → *Sur l'écran d'accueil*.
