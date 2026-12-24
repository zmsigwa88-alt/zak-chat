
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { initializeApp } = require("firebase-admin/app");
const {
  getFirestore,
  FieldValue,
  Timestamp,
  FieldPath
} = require("firebase-admin/firestore");

initializeApp();

const db = getFirestore();

const ADMIN_UID = "QSk0iY3CiTYnn7LVKCv023dOJ4A2";

const PAGE_SIZE = 400;
const MAX_PAGES = 5;

function safeString(value, fallback = "", max = 200) {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, max);
}

function cleanLanguages(data) {
  const source = Array.isArray(data.languages)
    ? data.languages
    : [data.languages || data.language];

  return [...new Set(
    source
      .filter(item => typeof item === "string")
      .map(item => item.trim().slice(0, 40))
      .filter(Boolean)
  )].slice(0, 20);
}

exports.migratePublicProfiles = onCall(
  {
    region: "africa-south1",
    maxInstances: 2,
    timeoutSeconds: 300,
    memory: "512MiB"
  },
  async (request) => {

    // 1. Super Admin security
    if (!request.auth || request.auth.uid !== ADMIN_UID) {
      throw new HttpsError(
        "permission-denied",
        "Only the Super Admin can perform this operation."
      );
    }

    // 2. Validate continuation cursor
    const cursor = request.data?.cursor ?? null;

    if (
      cursor !== null &&
      (typeof cursor !== "string" ||
       cursor.length === 0 ||
       cursor.length > 128)
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Invalid migration cursor."
      );
    }

    try {
      let migrated = 0;
      let lastCursor = cursor;
      let completed = false;

      for (let page = 0; page < MAX_PAGES; page++) {

        let query = db.collection("users")
          .orderBy(FieldPath.documentId())
          .limit(PAGE_SIZE);

        if (lastCursor) {
          const cursorDoc = await db
            .collection("users")
            .doc(lastCursor)
            .get();

          if (cursorDoc.exists) {
            query = query.startAfter(cursorDoc);
          } else {
            query = query.where(
              FieldPath.documentId(),
              ">",
              lastCursor
            );
          }
        }

        const snapshot = await query.get();

        if (snapshot.empty) {
          completed = true;
          break;
        }

        const batch = db.batch();

        for (const userDoc of snapshot.docs) {
          const data = userDoc.data();

          const publicProfile = {
            uid: userDoc.id,
            name: safeString(data.name, "Member", 80),
            username: safeString(data.username, "", 24),
            photoUrl: safeString(data.photoUrl, "", 500),
            country: safeString(data.country, "", 60),
            languages: cleanLanguages(data),
            isOnline: data.isOnline === true,
            updatedAt: FieldValue.serverTimestamp()
          };

          if (data.lastSeen instanceof Timestamp) {
            publicProfile.lastSeen = data.lastSeen;
          }

          batch.set(
            db.collection("publicProfiles").doc(userDoc.id),
            publicProfile,
            { merge: true }
          );
        }

        await batch.commit();

        migrated += snapshot.size;
        lastCursor = snapshot.docs[snapshot.docs.length - 1].id;

        if (snapshot.size < PAGE_SIZE) {
          completed = true;
          break;
        }
      }

      return {
        success: true,
        migratedProfiles: migrated,
        nextCursor: completed ? null : lastCursor,
        hasMore: !completed,
        message: completed
          ? "Public profiles migration completed."
          : "Migration batch completed. Continue with next cursor."
      };

    } catch (error) {
      console.error("Public profiles migration failed:", error);

      if (error instanceof HttpsError) {
        throw error;
      }

      throw new HttpsError(
        "internal",
        "Public profiles migration failed. Please retry safely."
      );
    }
  }
);
