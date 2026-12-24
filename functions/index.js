const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { initializeApp } = require("firebase-admin/app");
const {
  getFirestore,
  FieldValue,
  Timestamp
} = require("firebase-admin/firestore");

initializeApp();

const db = getFirestore();

const ADMIN_UID = "QSk0iY3CiTYnn7LVKCv023dOJ4A2";

function safeString(value, fallback = "", max = 200) {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, max);
}

exports.migratePublicProfiles = onCall(
  {
    region: "africa-south1",
    maxInstances: 2
  },
  async (request) => {
    if (!request.auth || request.auth.uid !== ADMIN_UID) {
      throw new HttpsError(
        "permission-denied",
        "Only the Super Admin can perform this operation."
      );
    }

    try {
      const snapshot = await db.collection("users").get();

      let count = 0;
      let batch = db.batch();
      let batchCount = 0;

      for (const userDoc of snapshot.docs) {
        const data = userDoc.data();

        const languages = Array.isArray(data.languages)
          ? data.languages
              .filter(item => typeof item === "string")
              .map(item => item.trim().slice(0, 40))
              .filter(Boolean)
              .slice(0, 20)
          : [
              safeString(
                data.languages || data.language,
                "Kiswahili",
                40
              )
            ];

        const publicProfile = {
          uid: userDoc.id,
          name: safeString(data.name, "Member", 80),
          username: safeString(data.username, "", 24),
          photoUrl: safeString(data.photoUrl, "", 500),
          country: safeString(data.country, "", 60),
          languages,
          isOnline: data.isOnline === true,
          updatedAt: FieldValue.serverTimestamp()
        };

        if (
          data.lastSeen instanceof Timestamp
        ) {
          publicProfile.lastSeen = data.lastSeen;
        }

        batch.set(
          db.collection("publicProfiles").doc(userDoc.id),
          publicProfile,
          { merge: true }
        );

        count++;
        batchCount++;

        if (batchCount >= 450) {
          await batch.commit();
          batch = db.batch();
          batchCount = 0;
        }
      }

      if (batchCount > 0) {
        await batch.commit();
      }

      return {
        success: true,
        migratedProfiles: count,
        message: "Public profiles migration completed."
      };

    } catch (error) {
      console.error("Migration failed:", error);

      throw new HttpsError(
        "internal",
        "Public profiles migration failed."
      );
    }
  }
);
