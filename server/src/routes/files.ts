import { Router } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { pool } from "../db/pool.js";
import type { Request, Response, NextFunction } from "express";

export const fileRouter = Router();

const MAX_SIZE = 5 * 1024 * 1024; 
const ALLOWED_EXTS = new Set([".jpg", ".jpeg", ".png", ".gif", ".pdf", ".txt"]); // R14-2: 허용 확장자

function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.user) {
    return res.status(401).json({ message: "로그인이 필요합니다." });
  }
  next();
}

const uploadDir = path.join(process.cwd(), "uploads");
fs.mkdirSync(uploadDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(uploadDir, { recursive: true });
      cb(null, uploadDir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${randomUUID()}${ext}`);
    },
  }),
  limits: {
    fileSize: MAX_SIZE,
  },
  fileFilter: (_req, file, cb) => {
    const decodedName = Buffer.from(file.originalname, "latin1").toString("utf8");
    file.originalname = decodedName;

    const ext = path.extname(decodedName).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      const err: any = new Error("허용되지 않은 파일 형식입니다.");
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
});

fileRouter.post(
  "/upload",
  requireAuth,
  (req, res, next) => {
    upload.single("file")(req, res, (err: any) => {
      if (!err) return next();

      if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ message: "파일 크기 제한(5MB)을 초과했습니다." });
      }

      if (err?.status === 400 || err instanceof multer.MulterError) {
        return res.status(400).json({ message: err.message || "잘못된 파일 요청입니다." });
      }
      return next(err);
    });
  },
  async (req, res, next) => {
    try {
      const user = req.session.user as any;
      const file = req.file;
      if (!file) {
        return res.status(400).json({ message: "no file" });
      }

      const postIdNum = Number(req.body.postId);
      if (!Number.isInteger(postIdNum) || postIdNum <= 0) {
        fs.unlink(file.path, () => {});
        return res.status(400).json({ message: "Invalid postId format" });
      }

      await pool.execute(
        `INSERT INTO attachments(post_id, user_id, original_name, stored_name, mime_type, size)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [postIdNum, user.id, file.originalname, file.filename, file.mimetype, file.size]
      );

      return res.json({ message: "uploaded" });
    } catch (err) {
      return next(err);
    }
  }
);

fileRouter.get("/download", requireAuth, async (req, res, next) => {
  try {
    const name = req.query.name;
    if (typeof name !== "string" || name.length === 0) {
      return res.status(400).json({ message: "파일이름이 올바르지 않습니다." });
    }

    const base = path.resolve(uploadDir);
    const target = path.resolve(base, name);
    if (!target.startsWith(base + path.sep)) {
      return res.status(400).json({ message: "파일이름이 올바르지 않습니다." });
    }

    const [rows]: any = await pool.execute(
      `SELECT a.id, a.post_id
         FROM attachments a
         JOIN posts p ON a.post_id = p.id
        WHERE a.stored_name = ?`,
      [name]
    );
    if (rows.length === 0) {
      return res.status(404).json({ message: "파일을 찾을 수 없습니다." });
    }

    return res.download(target);
  } catch (err) {
    return next(err);
  }
});
