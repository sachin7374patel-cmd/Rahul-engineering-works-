const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_engineer";
const BOB_UID = "bob_competitor";

const [emulatorHost, emulatorPortStr] = (
  process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"
).split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

function validProjectPayload(uid, overrides = {}) {
  const now = new Date(Date.now() - 2000);
  return {
    userId: uid,
    code: "REW-2025-01",
    title: "Apex Logistics PEB Steel Warehouse",
    category: "INDUSTRIAL_SHED",
    clientName: "Apex Logistics Pvt Ltd",
    location: "Pune Chakan MIDC",
    completionYear: "2025",
    durationMonths: 6,
    projectScale: "45,000 sq.ft • 220 MT",
    summary: "Turnkey design, fabrication, and erection of clear-span PEB shed.",
    technicalSpecs: ["Steel Grade: IS 2062 E350", "Clear Span: 38m"],
    highlights: ["Completed 15 days ahead of schedule"],
    clientFeedback: "Outstanding structural finish and safety discipline.",
    imagePresetKey: "steel_shed",
    localPhotoUri: "",
    featured: true,
    status: "FLAGSHIP",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function validInquiryPayload(uid, overrides = {}) {
  const now = new Date(Date.now() - 2000);
  return {
    userId: uid,
    clientName: "Vikram Desai",
    companyName: "Desai Infra Corp",
    phone: "+91 98111 22334",
    projectType: "Structural Steel & PEB",
    estimatedBudget: "1.5 Cr - 2.0 Cr",
    notes: "Needs 30,000 sq ft fabrication bay with 15T crane girder.",
    status: "NEW",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function validCompanyPayload(uid, overrides = {}) {
  const now = new Date(Date.now() - 2000);
  return {
    userId: uid,
    companyName: "Rahul Engineering Work",
    tagline: "Precision Steel & Industrial Turnkey Solutions",
    ownerName: "Rahul Sharma",
    phone: "+91 98260 45120",
    email: "projects@rahulengineeringwork.in",
    location: "Plot 42, Industrial Estate Phase II",
    experienceYears: 14,
    totalTonnage: "4,800+ MT",
    onTimeRate: "98.4%",
    certifications: ["ISO 9001:2015", "AWS D1.1 Certified"],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated user: cannot read or write any portfolio data", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).collection("projects").get());
  await assertFails(
    unauthDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("projects")
      .doc("proj_1")
      .set(validProjectPayload(ALICE_UID))
  );
  await assertFails(
    unauthDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("inquiries")
      .doc("inq_1")
      .set(validInquiryPayload(ALICE_UID))
  );
});

test("Authenticated owner: valid project create, partial update, list, and delete succeed", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const projectsRef = aliceDb.collection("users").doc(ALICE_UID).collection("projects");

  // Empty list query succeeds without undefined existing() error
  await assertSucceeds(projectsRef.get());

  await assertSucceeds(projectsRef.doc("proj_1").set(validProjectPayload(ALICE_UID)));
  await assertSucceeds(projectsRef.get());

  // Partial update preserving createdAt and userId
  await assertSucceeds(
    projectsRef.doc("proj_1").update({
      title: "Apex Logistics PEB Steel Warehouse Phase 2",
      featured: false,
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject ghost field on create (`id` or arbitrary key)
  await assertFails(
    projectsRef.doc("proj_2").set(validProjectPayload(ALICE_UID, { id: "proj_2" }))
  );

  // Reject future timestamp spoofing
  await assertFails(
    projectsRef
      .doc("proj_3")
      .set(validProjectPayload(ALICE_UID, { createdAt: new Date(Date.now() + 60000) }))
  );

  // Reject immutable createdAt mutation on update
  await assertFails(
    projectsRef.doc("proj_1").update({
      createdAt: new Date(Date.now() - 100),
      updatedAt: new Date(Date.now() - 100),
    })
  );

  await assertSucceeds(projectsRef.doc("proj_1").delete());
});

test("Cross-user isolation: Bob cannot read, create, update, or delete Alice's portfolio or inquiries", async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await adminDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("projects")
      .doc("proj_a")
      .set(validProjectPayload(ALICE_UID));
    await adminDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("inquiries")
      .doc("inq_a")
      .set(validInquiryPayload(ALICE_UID));
  });

  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("projects").get());
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).collection("projects").doc("proj_a").get()
  );
  await assertFails(
    bobDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("projects")
      .doc("proj_a")
      .update({ title: "Hijacked" })
  );
  await assertFails(
    bobDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("projects")
      .doc("proj_b")
      .set(validProjectPayload(BOB_UID))
  );
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).collection("inquiries").doc("inq_a").get()
  );
});

test("Authenticated owner: inquiry and company profile CRUD & schema bounds enforced", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const inqRef = aliceDb.collection("users").doc(ALICE_UID).collection("inquiries");
  const profileRef = aliceDb.collection("users").doc(ALICE_UID).collection("profile");

  await assertSucceeds(inqRef.doc("inq_1").set(validInquiryPayload(ALICE_UID)));
  await assertSucceeds(
    inqRef.doc("inq_1").update({
      status: "QUOTED",
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    inqRef.doc("inq_2").set(validInquiryPayload(ALICE_UID, { status: "INVALID_STATUS" }))
  );

  await assertSucceeds(profileRef.doc("company").set(validCompanyPayload(ALICE_UID)));
  await assertSucceeds(
    profileRef.doc("company").update({
      totalTonnage: "5,200+ MT",
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    profileRef.doc("company").update({
      experienceYears: 500,
      updatedAt: new Date(Date.now() - 500),
    })
  );
});
