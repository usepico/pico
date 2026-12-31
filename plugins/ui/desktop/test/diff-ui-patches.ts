// Patches for the desktop tests of pico/diff-ui, on an invented repository.
export const harborPatch = `diff --git a/assets/logo.png b/assets/logo.png
index 1082b15..d4663b8 100644
Binary files a/assets/logo.png and b/assets/logo.png differ
diff --git a/src/crane.ts b/src/crane.ts
new file mode 100644
index 0000000..4c7447a
--- /dev/null
+++ b/src/crane.ts
@@ -0,0 +1 @@
+export const crane = true;
diff --git a/src/dock.ts b/src/dock.ts
index c7b1cda..6c0d514 100644
--- a/src/dock.ts
+++ b/src/dock.ts
@@ -1,5 +1,5 @@
-export const berths = 12;
-export const tide = "high";
+export const berths = 14;
+export const tide = "low";
 
 export function dock(name: string) {
   return \`\${name} docked\`;
diff --git a/src/gone.ts b/src/gone.ts
deleted file mode 100644
index 0d30f1c..0000000
--- a/src/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-old file
diff --git a/src/pier.ts b/src/quay.ts
similarity index 87%
rename from src/pier.ts
rename to src/quay.ts
index 9e58e63..83be889 100644
--- a/src/pier.ts
+++ b/src/quay.ts
@@ -2,7 +2,7 @@ one
 two
 three
 four
-five
+FIVE
 six
 seven
 nine
`;

export const formatPatch = `From 8a519eb9a81032223148e7f3b745ba6609e5aebd Mon Sep 17 00:00:00 2001
From: Mara Quay <mara@example.test>
Subject: [PATCH 1/2] Raise the berths

---
 src/dock.ts | 2 +-
 1 file changed, 1 insertion(+), 1 deletion(-)

diff --git a/src/dock.ts b/src/dock.ts
index c7b1cda..6c0d514 100644
--- a/src/dock.ts
+++ b/src/dock.ts
@@ -1 +1 @@
-export const berths = 12;
+export const berths = 14;
-- 
2.43.0


From 0bb694ab7de31d865ffbf3b9246f9a82a6ed7748 Mon Sep 17 00:00:00 2001
From: Mara Quay <mara@example.test>
Subject: [PATCH 2/2] Note the tide

---
 src/tide.ts | 1 +
 1 file changed, 1 insertion(+)

diff --git a/src/tide.ts b/src/tide.ts
new file mode 100644
index 0000000..4c7447a
--- /dev/null
+++ b/src/tide.ts
@@ -0,0 +1 @@
+export const tide = "low";
-- 
2.43.0
`;

export const noNewline = `diff --git a/a.txt b/a.txt
index 1..2 100644
--- a/a.txt
+++ b/a.txt
@@ -1,2 +1,3 @@
 first
--- dashes
\\ No newline at end of file
+++ plus
+tab\there
`;

export const combined = `diff --cc a.txt
index 1,2..3
--- a/a.txt
+++ b/a.txt
@@@ -1,2 -1,2 +1,2 @@@
  one
++ two
`;

export const prose = "Thanks for the review.\n\nI will send the patch on Monday.\n";
