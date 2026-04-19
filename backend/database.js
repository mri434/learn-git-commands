import mysql from 'mysql2'

const pool=mysql.create({
    host: 'localhost',
    user: 'mri_project',
    password: '1234',
    database: 'ipl_db'
}).promise()

const result=await pool.query()