package yt.picolas.ghost.androidapp;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;

final class SessionFiles {
    private SessionFiles() {}

    static File mainAuthDirectory(File workspace) {
        return new File(workspace, "data/auth/ghost-bot");
    }

    static void erase(File file) throws IOException {
        File[] children = Files.isSymbolicLink(file.toPath()) ? null : file.listFiles();
        if (children != null) for (File child : children) erase(child);
        Files.deleteIfExists(file.toPath());
    }
}
