import mongoose from 'mongoose';
import dns from "dns"

dns.setServers(["8.8.8.8" , "8.8.4.4"])

export async function connectDB() {
    try {
        const conn = await mongoose.connect(process.env.MONGO_URI, 
            {
                serverSelectionTimeoutMS: 15000,
                socketTimeoutMS: 45000,
            });
      

        console.log(`MongoDB connected`);

        return conn.connection.getClient();
    } catch (error) {
        console.log(`error in connecting database ${error}`)
        throw error;
        
    }
   
}