import java.io.File;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.security.Key;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;

public class CheckKs {
  public static void main(String[] args) throws Exception {
    String path = args[0];
    String envFile = args[1];
    String storePass = stripNewlines(System.getenv("ANDROID_KEYSTORE_PASSWORD"));
    String keyPass = stripNewlines(System.getenv("ANDROID_KEY_PASSWORD"));
    String rawAlias = stripNewlines(System.getenv("ANDROID_KEY_ALIAS")).trim();

    KeyStore ks;
    try {
      ks = KeyStore.getInstance(new File(path), storePass.toCharArray());
    } catch (Exception e) {
      System.err.println(
          "ERROR: Could not open android-release.jks ("
              + e.getClass().getSimpleName()
              + ": "
              + e.getMessage()
              + "). Check ANDROID_KEYSTORE_PASSWORD or ANDROID_KEYSTORE_BASE64.");
      System.exit(1);
      return;
    }

    String storeType = ks.getType();
    System.out.println("Keystore opened successfully. Type: " + storeType);

    List<String> allAliases = new ArrayList<>();
    Enumeration<String> en = ks.aliases();
    while (en.hasMoreElements()) {
      String a = en.nextElement();
      if (ks.isKeyEntry(a)) {
        allAliases.add(a);
      }
    }
    if (allAliases.isEmpty()) {
      System.err.println("ERROR: No private key entries found inside android-release.jks.");
      System.exit(1);
    }

    String resolvedAlias = null;
    for (String a : allAliases) {
      if (a.equals(rawAlias)) {
        resolvedAlias = a;
        break;
      }
    }
    if (resolvedAlias == null) {
      for (String a : allAliases) {
        if (a.equalsIgnoreCase(rawAlias)) {
          resolvedAlias = a;
          System.out.println("NOTE: Matched alias case-insensitively inside keystore.");
          break;
        }
      }
    }
    if (resolvedAlias == null && allAliases.size() == 1) {
      resolvedAlias = allAliases.get(0);
      System.out.println(
          "WARNING: ANDROID_KEY_ALIAS did not match; using the sole private key entry in the keystore.");
    }
    if (resolvedAlias == null) {
      System.err.println(
          "ERROR: ANDROID_KEY_ALIAS not found. Available private key entries: "
              + String.join(", ", allAliases));
      System.exit(1);
    }

    boolean useStorePass = false;
    Key key = null;
    String keyErr = null;
    try {
      key = ks.getKey(resolvedAlias, keyPass.toCharArray());
    } catch (Exception e) {
      keyErr = e.getClass().getSimpleName() + ": " + e.getMessage();
    }
    if (key == null) {
      try {
        key = ks.getKey(resolvedAlias, storePass.toCharArray());
        if (key != null) {
          useStorePass = true;
          System.out.println(
              "WARNING: ANDROID_KEY_PASSWORD did not unlock the key; ANDROID_KEYSTORE_PASSWORD succeeded and will be used.");
        }
      } catch (Exception e) {
        if (keyErr == null) {
          keyErr = e.getClass().getSimpleName() + ": " + e.getMessage();
        }
      }
    }
    if (key == null) {
      System.err.println(
          "ERROR: Found alias in keystore, but neither ANDROID_KEY_PASSWORD nor ANDROID_KEYSTORE_PASSWORD unlocked the private key ("
              + keyErr
              + ").");
      System.exit(1);
    }
    if (ks.getCertificate(resolvedAlias) == null) {
      System.err.println("ERROR: Private key found, but certificate is missing for alias.");
      System.exit(1);
    }

    String lines =
        "ANDROID_KEYSTORE_TYPE="
            + storeType
            + "\n"
            + "ANDROID_RESOLVED_KEY_ALIAS="
            + resolvedAlias
            + "\n"
            + "USE_STOREPASS_AS_KEYPASS="
            + (useStorePass ? "true" : "false")
            + "\n";
    Files.writeString(Paths.get(envFile), lines, StandardOpenOption.APPEND);
    System.out.println("Keystore, alias, private key, and certificate verified successfully.");
  }

  private static String stripNewlines(String s) {
    return s == null ? "" : s.replace("\r", "").replace("\n", "");
  }
}
