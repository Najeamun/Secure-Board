import { Router } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { pool } from "../db/pool.js";
import type { Request, Response, NextFunction } from "express";


export const fileRouter = Router();

function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.user) {
    return res.status(401).json({ message: "로그인이 필요합니다." });
  }
  next();
}

const uploadDir = path.join(process.cwd(), "uploads");
fs.mkdirSync(uploadDir, {recursive:true});

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(uploadDir, {recursive:true});
      cb(null, uploadDir);
    },
    filename: (_req, file, cb) => {
      // 브라우저가 보낸 한글 파일명이 깨지지 않도록 UTF-8로 다시 읽음
      file.originalname = Buffer.from(file.originalname, "latin1").toString("utf8");
      cb(null, `${Date.now()}_${path.basename(file.originalname)}`);
    }
  })
});

fileRouter.post("/upload", requireAuth, upload.single("file"), async (req, res) => {
  const user = req.session.user as any;
  const file = req.file;
  if (!file) return res.status(400).json({message: "no file"});

  await pool.execute(
  `INSERT INTO attachments(post_id, user_id, original_name, stored_name, mime_type, size)
   VALUES (?, ?, ?, ?, ?, ?)`,
  [req.body.postId, user?.id ?? 1, file.originalname, file.filename, file.mimetype, file.size]
);

  res.json({
    message: "uploaded",
    file
  });
});
 
fileRouter.get("/download", requireAuth, async (req, res) => {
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
  res.sendFile(target);
});
